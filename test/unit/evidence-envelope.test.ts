/**
 * Unit tests for evidence-envelope validation, redaction, writing and tailing.
 *
 * Raw sensitive payload fields are refused unless redacted to a hash and length, so a saved evidence log never holds a user's secrets.
 * New events are appended as JSON lines, and tailing returns only the newest envelopes that validate.
 */
import { describe, it, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  appendEvidenceEnvelope,
  createEvidenceEnvelope,
  tailEvidenceEvents,
  validateEvidenceEnvelope,
} from "../../src/cli/evidence/envelope.js";
import type {
  EvidenceEnvelope,
  EvidenceEventKind,
} from "../../src/cli/evidence/envelope.js";
import { redactEvidenceText } from "../../src/cli/evidence/redaction.js";
import { HookRegistrationTracker } from "../../src/cli/evidence/hook-registration.js";
import { runConcurrentQualityWorkers } from "../helpers/concurrent-quality-workers.js";

/**
 * Hardlink `existingPath` to `linkPath`, or report the test as skipped when the
 * host filesystem refuses hardlinks.
 *
 * Stating the host-capability contract in one helper keeps a runtime capability
 * guard from reading like a committed focused or skipped test at the call site.
 *
 * @param testContext - Running test context used to record the skip reason.
 * @param existingPath - Existing file the hardlink should point at.
 * @param linkPath - Hardlink path this fixture writes.
 * @returns True when the caller must return early because the host filesystem
 *   blocks hardlinks; throws any error that is not a hardlink-capability refusal.
 * @throws the hardlink error for anything but EACCES, EPERM or EXDEV, which skip the test
 */
function skipWhenHardlinksUnsupported(
  testContext: TestContext,
  existingPath: string,
  linkPath: string,
): boolean {
  try {
    linkSync(existingPath, linkPath);
    return false;
  } catch (error) {
    if (
      error instanceof Error &&
      ["EACCES", "EPERM", "EXDEV"].includes(
        (error as NodeJS.ErrnoException).code ?? "",
      )
    ) {
      testContext.skip("Skipped: host filesystem blocks hardlinks");
      return true;
    }
    throw error;
  }
}

const PROJECT_ROOT = resolve(import.meta.dirname, "..", "..");

/** Noon local time on 17 May 2026. Event files take the local date, so this one is `2026-05-17.jsonl` in every timezone. */
const LOCAL_NOON_TIMESTAMP = new Date(2026, 4, 17, 12).toISOString();

const CURRENT_EVENT_KINDS = {
  "terminal.create": "terminal.create",
  "terminal.delete": "terminal.delete",
  "terminal.upload": "terminal.upload",
  "terminal.send": "terminal.send",
  "prompt.launch": "prompt.launch",
  "prompt.send": "prompt.send",
  "audit.exec": "audit.exec",
  "audit.run": "audit.run",
  "setup.prompt": "setup.prompt",
  "quality.prompt": "quality.prompt",
  "quality.persisted": "quality.persisted",
  "quality.rejected": "quality.rejected",
  "index.regenerate": "index.regenerate",
  "project.save": "project.save",
  "project.remove": "project.remove",
  "project.switch": "project.switch",
  "hook.verify": "hook.verify",
  "hook.registration": "hook.registration",
  "plan.time": "plan.time",
} satisfies Record<EvidenceEventKind, EvidenceEventKind>;

const FORBIDDEN_RAW_PAYLOAD_KEYS = [
  "prompt",
  "output",
  "terminal_output",
  "terminal_scrollback",
  "scrollback",
  "upload_content",
  "upload_data",
  "screenshot",
  "raw_json",
  "raw_html",
  "raw_tool_output",
  "tool_output",
] as const;

/** Check framework-relative evidence paths against the live repo root. */
function frameworkPathExists(path: string): boolean {
  return existsSync(join(PROJECT_ROOT, path));
}

/** Run one filesystem scenario in an isolated project and remove it afterward. */
function withTempProject<T>(scenario: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), "goat-flow-evidence-"));
  try {
    return scenario(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * Create a symlink, or skip when the host blocks unprivileged link fixtures.
 * It swallows that platform failure into a skip rather than a red test.
 *
 * @throws the symlink error for anything but EPERM, which skips the test
 */
function symlinkOrSkip(
  testContext: TestContext,
  target: string,
  link: string,
  type?: "dir",
): boolean {
  try {
    symlinkSync(target, link, type);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM") {
      testContext.skip(
        "Skipped: host blocks unprivileged symlinks (Windows without Developer Mode)",
      );
      return false;
    }
    throw error;
  }
}

/** Return the validation message a producer sees after attempting to persist raw local evidence. */
function rawPayloadValidationMessage(
  eventType: EvidenceEventKind,
  forbiddenKey: (typeof FORBIDDEN_RAW_PAYLOAD_KEYS)[number],
): string {
  const envelope = createEvidenceEnvelope({
    eventType,
    actor: "server",
    projectRoot: PROJECT_ROOT,
    timestamp: "2026-05-17T01:02:03.000Z",
    payload: {
      producer_metadata: { [forbiddenKey]: "sensitive fixture value" },
    },
  });

  return validateEvidenceEnvelope(envelope)[0] ?? "";
}

describe("EvidenceEnvelope", () => {
  it("adapts CheckEvidence and validates runtime envelope fields", () => {
    const envelope = createEvidenceEnvelope({
      eventType: "audit.run",
      actor: "server",
      projectRoot: PROJECT_ROOT,
      timestamp: "2026-05-17T01:02:03.000Z",
      payload: { status: "pass", cached: false },
    });

    assert.equal(envelope.source_type, "spec");
    assert.equal(envelope.verified_on, "2026-05-17");
    assert.equal(envelope.normative_level, "BEST_PRACTICE");
    assert.deepEqual(
      validateEvidenceEnvelope(envelope, frameworkPathExists),
      [],
    );
  });

  it("rejects raw sensitive payload fields unless they are redacted", () => {
    const envelope = createEvidenceEnvelope({
      eventType: "quality.prompt",
      actor: "server",
      projectRoot: PROJECT_ROOT,
      timestamp: "2026-05-17T01:02:03.000Z",
      payload: { prompt: "raw prompt text" },
    });

    assert.match(
      validateEvidenceEnvelope(envelope)[0] ?? "",
      /prompt.*redacted/i,
    );
  });

  describe("raw payload boundary", () => {
    // Each named case tells maintainers exactly which forbidden producer field regressed.
    for (const forbiddenKey of FORBIDDEN_RAW_PAYLOAD_KEYS) {
      // A representative event proves nested producer metadata follows the key policy.
      it(`rejects raw ${forbiddenKey} metadata`, () => {
        assert.match(
          rawPayloadValidationMessage("audit.run", forbiddenKey),
          new RegExp(`${forbiddenKey}.*redacted`, "iu"),
        );
      });
    }

    // Each named event case makes a future union addition visible in focused test output.
    for (const eventType of Object.values(CURRENT_EVENT_KINDS)) {
      // One representative forbidden key proves the event cannot bypass shared validation.
      it(`applies raw-content validation to ${eventType}`, () => {
        assert.match(
          rawPayloadValidationMessage(eventType, "raw_tool_output"),
          /raw_tool_output.*redacted/iu,
        );
      });
    }
  });

  it("redacts sensitive text as hash plus byte length", () => {
    const raw = "launch this prompt";
    const redacted = redactEvidenceText("terminal launch prompt", raw);

    assert.equal(redacted.kind, "redacted");
    assert.equal(redacted.label, "terminal launch prompt");
    assert.equal(redacted.length, Buffer.byteLength(raw, "utf-8"));
    assert.match(redacted.sha256, /^[a-f0-9]{64}$/u);
    assert.doesNotMatch(JSON.stringify(redacted), /launch this prompt/);

    const envelope = createEvidenceEnvelope({
      eventType: "prompt.launch",
      actor: "server",
      projectRoot: PROJECT_ROOT,
      timestamp: "2026-05-17T01:02:03.000Z",
      payload: { prompt: redacted },
    });
    assert.deepEqual(validateEvidenceEnvelope(envelope), []);
  });

  it("appends JSONL events and tails the newest validated envelopes", () => {
    withTempProject((root) => {
      const first = createEvidenceEnvelope({
        eventType: "audit.run",
        actor: "server",
        projectRoot: root,
        timestamp: "2026-05-17T00:00:00.000Z",
        payload: { status: "fail" },
      });
      const second = createEvidenceEnvelope({
        eventType: "quality.prompt",
        actor: "server",
        projectRoot: root,
        timestamp: "2026-05-17T00:01:00.000Z",
        payload: { prompt: redactEvidenceText("quality prompt", "secret") },
      });

      const firstResult = appendEvidenceEnvelope(root, first);
      const secondResult = appendEvidenceEnvelope(root, second);
      assert.equal(firstResult.ok, true);
      assert.equal(secondResult.ok, true);
      assert.ok(secondResult.path);
      assert.match(readFileSync(secondResult.path, "utf-8"), /quality\.prompt/);

      const tailed = tailEvidenceEvents(root, 1);
      assert.equal(tailed.length, 1);
      assert.equal(tailed[0]?.event_kind, "quality.prompt");
      assert.deepEqual(
        validateEvidenceEnvelope(tailed[0] as EvidenceEnvelope),
        [],
      );
    });
  });

  it("buckets daily event files by the process-local calendar date", () => {
    withTempProject((root) => {
      const childSource = `
        import { appendEvidenceEnvelope, createEvidenceEnvelope } from "./src/cli/evidence/envelope.js";
        const [projectRoot, timestamp] = process.argv.slice(1);
        const envelope = createEvidenceEnvelope({
          eventType: "plan.time",
          actor: "cli",
          projectRoot,
          timestamp,
        });
        const result = appendEvidenceEnvelope(projectRoot, envelope);
        process.stdout.write(JSON.stringify({ path: result.path, verifiedOn: envelope.verified_on }));
      `;
      const child = spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--input-type=module",
          "--eval",
          childSource,
          root,
          "2026-08-25T19:29:04.000Z",
        ],
        {
          cwd: PROJECT_ROOT,
          encoding: "utf-8",
          env: { ...process.env, TZ: "Australia/Melbourne" },
        },
      );

      assert.equal(child.status, 0, child.stderr);
      assert.deepEqual(JSON.parse(child.stdout), {
        path: join(root, ".goat-flow", "logs", "events", "2026-08-26.jsonl"),
        verifiedOn: "2026-08-25",
      });
    });
  });

  it("accepts concurrent event-directory creation only when the winner made a real directory", async () => {
    const root = mkdtempSync(join(tmpdir(), "goat-flow-evidence-race-"));
    try {
      const outcomes = await runConcurrentQualityWorkers(
        "append-evidence",
        root,
      );

      assert.equal(outcomes.length, 2);
      assert.equal(outcomes[0]?.result.ok, true, JSON.stringify(outcomes[0]));
      assert.equal(outcomes[1]?.result.ok, true, JSON.stringify(outcomes[1]));
      const eventsDirectory = lstatSync(
        join(root, ".goat-flow", "logs", "events"),
      );
      assert.equal(eventsDirectory.isDirectory(), true);
      assert.equal(eventsDirectory.isSymbolicLink(), false);
      const events = tailEvidenceEvents(root, 10);
      assert.equal(events.length, 2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps append failures non-fatal", () => {
    withTempProject((root) => {
      mkdirSync(join(root, ".goat-flow", "logs"), { recursive: true });
      writeFileSync(join(root, ".goat-flow", "logs", "events"), "file");
      const warnings: string[] = [];
      const envelope = createEvidenceEnvelope({
        eventType: "audit.run",
        actor: "server",
        projectRoot: root,
        timestamp: "2026-05-17T00:00:00.000Z",
        payload: { status: "pass" },
      });

      const result = appendEvidenceEnvelope(root, envelope, {
        onWarning: (message) => warnings.push(message),
      });

      assert.equal(result.ok, false);
      assert.match(
        result.error ?? "",
        /EEXIST|ENOTDIR|not a directory|project-local directory/i,
      );
      assert.match(warnings[0] ?? "", /failed to append event/i);
    });
  });

  // Covers a symlinked events directory, because appending must never let writes escape the project.
  it("rejects a symlinked events directory without writing outside the project", (testContext) => {
    withTempProject((root) => {
      const outsideDirectory = mkdtempSync(
        join(tmpdir(), "goat-flow-evidence-outside-"),
      );
      try {
        mkdirSync(join(root, ".goat-flow", "logs"), { recursive: true });
        if (
          !symlinkOrSkip(
            testContext,
            outsideDirectory,
            join(root, ".goat-flow", "logs", "events"),
            "dir",
          )
        ) {
          return;
        }
        const envelope = createEvidenceEnvelope({
          eventType: "hook.verify",
          actor: "cli",
          projectRoot: root,
          timestamp: "2026-05-17T00:00:00.000Z",
          payload: { status: "unsupported" },
        });

        const result = appendEvidenceEnvelope(root, envelope, {
          onWarning: () => undefined,
        });

        assert.equal(result.ok, false);
        assert.deepEqual(readdirSync(outsideDirectory), []);
      } finally {
        rmSync(outsideDirectory, { recursive: true, force: true });
      }
    });
  });

  // Covers a symlinked daily event file, because appending writes must never change the symlink target.
  it("rejects a symlinked daily event file without changing its target", (testContext) => {
    withTempProject((root) => {
      const outsideDirectory = mkdtempSync(
        join(tmpdir(), "goat-flow-evidence-victim-"),
      );
      try {
        const eventsDirectory = join(root, ".goat-flow", "logs", "events");
        const victimPath = join(outsideDirectory, "victim.jsonl");
        mkdirSync(eventsDirectory, { recursive: true });
        writeFileSync(victimPath, "keep\n", "utf-8");
        if (
          !symlinkOrSkip(
            testContext,
            victimPath,
            join(eventsDirectory, "2026-05-17.jsonl"),
          )
        ) {
          return;
        }
        const envelope = createEvidenceEnvelope({
          eventType: "audit.run",
          actor: "server",
          projectRoot: root,
          timestamp: LOCAL_NOON_TIMESTAMP,
          payload: { status: "pass" },
        });

        const result = appendEvidenceEnvelope(root, envelope, {
          onWarning: () => undefined,
        });

        assert.equal(result.ok, false);
        assert.equal(readFileSync(victimPath, "utf-8"), "keep\n");
      } finally {
        rmSync(outsideDirectory, { recursive: true, force: true });
      }
    });
  });

  // Covers a hardlinked daily event file, because appending writes must never change its peer.
  it("rejects a hardlinked daily event file without changing its peer", (testContext) => {
    withTempProject((root) => {
      const eventsDirectory = join(root, ".goat-flow", "logs", "events");
      const victimPath = join(root, "victim.jsonl");
      mkdirSync(eventsDirectory, { recursive: true });
      writeFileSync(victimPath, "keep\n", "utf-8");
      if (
        skipWhenHardlinksUnsupported(
          testContext,
          victimPath,
          join(eventsDirectory, "2026-05-17.jsonl"),
        )
      ) {
        return;
      }
      const envelope = createEvidenceEnvelope({
        eventType: "audit.run",
        actor: "server",
        projectRoot: root,
        timestamp: LOCAL_NOON_TIMESTAMP,
        payload: { status: "pass" },
      });

      const result = appendEvidenceEnvelope(root, envelope, {
        onWarning: () => undefined,
      });

      assert.equal(result.ok, false);
      assert.equal(readFileSync(victimPath, "utf-8"), "keep\n");
    });
  });

  describe("hook.registration schema validation", () => {
    const validFile = {
      path: ".codex/hooks.json",
      agent: "codex",
      write_status: "written",
      before_state: "present",
      after_state: "present",
      before_sha256: "a".repeat(64),
      after_sha256: "b".repeat(64),
      changes: [
        {
          hook_id: "deny-dangerous",
          change: "updated",
          fields: ["command"],
          moved: true,
        },
      ],
    };

    /**
     * Build a baseline valid `hook.registration` envelope with optional top-level or payload overrides.
     *
     * @param overrides - optional envelope fields overriding producer, actor, or project_path
     * @param payloadOverrides - optional payload fields overriding action, outcome, files, or extra keys
     * @returns candidate `EvidenceEnvelope` for schema validation tests
     */
    const validEnvelope = (
      overrides: Partial<EvidenceEnvelope> = {},
      payloadOverrides: Record<string, unknown> = {},
    ): EvidenceEnvelope =>
      createEvidenceEnvelope({
        producer: "hook-registration",
        eventType: "hook.registration",
        actor: "cli",
        projectRoot: PROJECT_ROOT,
        timestamp: "2026-12-14T02:45:00.000Z",
        payload: {
          operation_id: "op-12345678",
          entry_point: "hooks-cli",
          action: "sync",
          outcome: "changed",
          review_digest: "c".repeat(64),
          files: [validFile],
          ...payloadOverrides,
        } as EvidenceEnvelope["payload"],
        ...overrides,
      });

    it("accepts bounded hook.registration envelopes and preserves historical hook.verify and plan.time records", () => {
      assert.deepEqual(
        validateEvidenceEnvelope(validEnvelope(), frameworkPathExists),
        [],
      );
      withTempProject((root) => {
        const verify = createEvidenceEnvelope({
          producer: "hooks-runtime-evidence",
          eventType: "hook.verify",
          actor: "cli",
          projectRoot: root,
          timestamp: "2026-12-14T02:40:00.000Z",
          payload: { hook_id: "deny-dangerous", verdict: "pass" },
        });
        const timing = createEvidenceEnvelope({
          producer: "plans-time",
          eventType: "plan.time",
          actor: "cli",
          projectRoot: root,
          timestamp: "2026-12-14T02:41:00.000Z",
          payload: { action: "start", category: "product" },
        });
        const reg = validEnvelope({ project_path: root });
        assert.equal(appendEvidenceEnvelope(root, verify).ok, true);
        assert.equal(appendEvidenceEnvelope(root, timing).ok, true);
        assert.equal(appendEvidenceEnvelope(root, reg).ok, true);

        const tailed = tailEvidenceEvents(root, 10);
        assert.deepEqual(
          tailed.map((entry) => entry.event_kind),
          ["hook.verify", "plan.time", "hook.registration"],
        );
      });
    });

    // Fixture purpose: exercise every rejected hook.registration mutation (bad producer, actor, keys, paths,
    // digests, outcome mismatches, and oversized arrays) through validation, append, and JSONL tailing.
    // Side effects: writes temporary daily JSONL files inside a disposable temp directory removed by cleanup.
    it("rejects unsafe keys, invalid actors, raw commands, bad outcomes, and oversized payloads on both append and read", () => {
      const invalidCases: Array<[string, EvidenceEnvelope]> = [
        ["wrong producer", validEnvelope({ producer: "other-producer" })],
        ["dashboard actor disallowed", validEnvelope({ actor: "dashboard" })],
        [
          "unexpected raw command key",
          validEnvelope({}, { raw_command: "node -e ..." }),
        ],
        [
          "arbitrary host path",
          validEnvelope({}, { files: [{ ...validFile, path: "/etc/passwd" }] }),
        ],
        [
          "mismatched agent for path",
          validEnvelope({}, { files: [{ ...validFile, agent: "claude" }] }),
        ],
        [
          "missing digest when present",
          validEnvelope({}, { files: [{ ...validFile, after_sha256: null }] }),
        ],
        [
          "unchanged outcome with written file",
          validEnvelope({}, { outcome: "unchanged" }),
        ],
        [
          "changed outcome with unknown write alongside a valid write",
          validEnvelope(
            {},
            {
              outcome: "changed",
              files: [
                {
                  ...validFile,
                  path: ".claude/settings.json",
                  agent: "claude",
                },
                { ...validFile, write_status: "unknown", changes: [] },
              ],
            },
          ),
        ],
        [
          "same-byte-rewrite with different digests",
          validEnvelope(
            {},
            {
              files: [
                {
                  ...validFile,
                  write_status: "same-byte-rewrite",
                  changes: [],
                },
              ],
            },
          ),
        ],
        [
          "written with identical present digests",
          validEnvelope(
            {},
            {
              files: [
                {
                  ...validFile,
                  write_status: "written",
                  after_sha256: validFile.before_sha256,
                },
              ],
            },
          ),
        ],
        [
          "written with missing after_state",
          validEnvelope(
            {},
            {
              files: [
                {
                  ...validFile,
                  write_status: "written",
                  after_state: "missing",
                  after_sha256: null,
                },
              ],
            },
          ),
        ],
        [
          "failed unknown write with attributed changes",
          validEnvelope(
            {},
            {
              outcome: "failed",
              files: [
                {
                  ...validFile,
                  write_status: "unknown",
                },
              ],
            },
          ),
        ],
        [
          "unknown before_state with attributed changes",
          validEnvelope(
            {},
            {
              outcome: "failed",
              files: [
                {
                  ...validFile,
                  before_state: "unknown",
                  before_sha256: null,
                },
              ],
            },
          ),
        ],
        [
          "too many files (>16)",
          validEnvelope(
            {},
            {
              files: Array.from({ length: 17 }, () => validFile),
            },
          ),
        ],
        [
          "oversized payload (>16 KiB byte budget)",
          validEnvelope(
            {},
            {
              files: Array.from({ length: 16 }, () => ({
                ...validFile,
                changes: Array.from({ length: 32 }, (_, index) => ({
                  hook_id: `hook-entry-${String(index).padStart(2, "0")}`,
                  change: "updated",
                  fields: ["command", "commandWindows", "timeout"],
                  moved: false,
                })),
              })),
            },
          ),
        ],
      ];

      withTempProject((root) => {
        const eventsDir = join(root, ".goat-flow", "logs", "events");
        mkdirSync(eventsDir, { recursive: true });
        const logPath = join(eventsDir, "2026-12-14.jsonl");
        for (const [label, candidate] of invalidCases) {
          const errors = validateEvidenceEnvelope(candidate);
          assert.ok(errors.length > 0, `expected error for ${label}`);
          const append = appendEvidenceEnvelope(root, candidate, {
            onWarning: () => undefined,
          });
          assert.equal(append.ok, false, `append must refuse ${label}`);
          writeFileSync(logPath, `${JSON.stringify(candidate)}\n`, "utf-8");
          assert.deepEqual(
            tailEvidenceEvents(root, 10, "hook.registration"),
            [],
            `tail must ignore invalid ${label}`,
          );
        }
        const oversizedCase = invalidCases.at(-1)?.[1];
        assert.ok(oversizedCase);
        assert.ok(
          validateEvidenceEnvelope(oversizedCase).some((message) =>
            message.includes("exceeds 16384 byte budget"),
          ),
          "oversized payload fixture must trip the 16 KiB byte budget directly",
        );
      });
    });

    // Fixture purpose: confirm schema validation, append, and tailing reject row changes whose `change`, `moved`, and `fields` contradict each other.
    // Side effects: writes disposable daily JSONL files inside a temp directory removed by cleanup.
    it("rejects contradictory moved, updated, and added row changes on append and tail", () => {
      const contradictoryRows = [
        {
          label: "object with no callable string conversion",
          change: { ...validFile.changes[0], change: { toString: null } },
        },
        {
          label: "moved row with moved: false and non-empty fields",
          change: {
            hook_id: "deny-dangerous",
            change: "moved",
            fields: ["command"],
            moved: false,
          },
        },
        {
          label: "updated row with empty fields",
          change: {
            hook_id: "deny-dangerous",
            change: "updated",
            fields: [],
            moved: false,
          },
        },
        {
          label: "added row with moved: true",
          change: {
            hook_id: "deny-dangerous",
            change: "added",
            fields: [],
            moved: true,
          },
        },
      ] as const;

      withTempProject((root) => {
        const eventsDir = join(root, ".goat-flow", "logs", "events");
        mkdirSync(eventsDir, { recursive: true });
        const logPath = join(eventsDir, "2026-12-14.jsonl");
        for (const { label, change } of contradictoryRows) {
          const candidate = validEnvelope(
            {},
            { files: [{ ...validFile, changes: [change] }] },
          );
          assert.ok(validateEvidenceEnvelope(candidate).length > 0, label);
          assert.equal(
            appendEvidenceEnvelope(root, candidate, {
              onWarning: () => undefined,
            }).ok,
            false,
            label,
          );
          writeFileSync(logPath, `${JSON.stringify(candidate)}\n`, "utf-8");
          assert.deepEqual(
            tailEvidenceEvents(root, 10, "hook.registration"),
            [],
            label,
          );
        }
      });
    });

    // Fixture purpose: verify Antigravity enabled toggles produce row changes, formatting-only rewrites stay quiet,
    // and removing a preceding duplicate reports a rank move without inventing a command edit.
    // Side effects: writes disposable provider hook config files and event logs inside a temp directory removed by cleanup.
    it("records Antigravity enabled toggles and shifted duplicate removals without false command edits", () => {
      withTempProject((root) => {
        mkdirSync(join(root, ".agents"), { recursive: true });
        mkdirSync(join(root, ".claude"), { recursive: true });
        const agPath = join(root, ".agents", "hooks.json");
        const agCmd =
          "node .goat-flow/hooks/run-hook.mjs deny-dangerous.mjs antigravity:policy:goat-flow.hook-result.v1:pre-tool:1:25000";
        /**
         * Serialize one Antigravity hook config fixture with controlled `enabled` flag and indentation.
         *
         * @param enabled - value written to the `deny-dangerous.enabled` toggle
         * @param pretty - whether to format JSON with 2-space indentation or compact single-line output
         * @returns newline-terminated JSON text for `.agents/hooks.json`
         */
        const agDoc = (enabled: boolean, pretty: boolean): string =>
          JSON.stringify(
            {
              "deny-dangerous": {
                enabled,
                PreToolUse: [{ hooks: [{ command: agCmd }] }],
              },
            },
            null,
            pretty ? 2 : 0,
          ) + "\n";

        // 1. Toggling Antigravity enabled: false -> true emits an updated row change on "other".
        writeFileSync(agPath, agDoc(false, true), "utf-8");
        const toggleTracker = new HookRegistrationTracker();
        toggleTracker.captureBefore(root, ".agents/hooks.json");
        const enabledJson = agDoc(true, true);
        writeFileSync(agPath, enabledJson, "utf-8");
        toggleTracker.markWritten(root, ".agents/hooks.json", enabledJson);
        toggleTracker.freezeAfter(root);
        toggleTracker.finalizeAndRecord(root, {
          actor: "cli",
          entryPoint: "hooks-cli",
          action: "sync",
          failed: false,
        });
        const toggleFiles = tailEvidenceEvents(
          root,
          10,
          "hook.registration",
        ).at(-1)?.payload?.files as Array<Record<string, unknown>>;
        assert.deepEqual(toggleFiles[0]?.changes, [
          {
            hook_id: "deny-dangerous",
            change: "updated",
            fields: ["other"],
            moved: false,
          },
        ]);

        // 2. Formatting-only rewrite with unchanged enabled flag emits zero row changes.
        const formatTracker = new HookRegistrationTracker();
        formatTracker.captureBefore(root, ".agents/hooks.json");
        const compactEnabledJson = agDoc(true, false);
        writeFileSync(agPath, compactEnabledJson, "utf-8");
        formatTracker.markWritten(
          root,
          ".agents/hooks.json",
          compactEnabledJson,
        );
        formatTracker.freezeAfter(root);
        formatTracker.finalizeAndRecord(root, {
          actor: "cli",
          entryPoint: "hooks-cli",
          action: "sync",
          failed: false,
        });
        const formatFiles = tailEvidenceEvents(
          root,
          10,
          "hook.registration",
        ).at(-1)?.payload?.files as Array<Record<string, unknown>>;
        assert.deepEqual(formatFiles[0]?.changes, []);

        // A named definition and the event wrapper both affect whether Antigravity can run the command.
        const stop = {
          command:
            "node .goat-flow/hooks/run-hook.mjs post-turn-safety.mjs post-turn",
        };
        const direct = { Stop: [stop] };
        const repaired = JSON.stringify({ "post-turn-safety": direct });
        for (const before of [
          { "renamed-managed-policy": direct },
          { "post-turn-safety": { Stop: [{ hooks: [stop] }] } },
        ]) {
          writeFileSync(agPath, JSON.stringify(before));
          const tracker = new HookRegistrationTracker();
          tracker.captureBefore(root, ".agents/hooks.json");
          writeFileSync(agPath, repaired);
          tracker.markWritten(root, ".agents/hooks.json", repaired);
          tracker.freezeAfter(root);
          tracker.finalizeAndRecord(root, {
            actor: "cli",
            entryPoint: "hooks-cli",
            action: "sync",
            failed: false,
          });
          const files = tailEvidenceEvents(root, 1, "hook.registration")[0]
            ?.payload?.files as Array<Record<string, unknown>>;
          assert.deepEqual(files[0]?.changes, [
            {
              hook_id: "post-turn-safety",
              change: "updated",
              fields: ["other"],
              moved: false,
            },
          ]);
        }

        // 3. Removing a preceding legacy duplicate shifts the canonical command from rank 1 to 0 without reporting a command edit.
        const claudePath = join(root, ".claude", "settings.json");
        const legacyStop = "bash .goat-flow/hooks/post-turn-safety.sh";
        const canonicalStop =
          "node .goat-flow/hooks/run-hook.mjs post-turn-safety.mjs post-turn";
        writeFileSync(
          claudePath,
          JSON.stringify({
            hooks: {
              Stop: [
                { hooks: [{ type: "command", command: legacyStop }] },
                { hooks: [{ type: "command", command: canonicalStop }] },
              ],
            },
          }) + "\n",
          "utf-8",
        );
        const dedupTracker = new HookRegistrationTracker();
        dedupTracker.captureBefore(root, ".claude/settings.json");
        const dedupJson =
          JSON.stringify({
            hooks: {
              Stop: [{ hooks: [{ type: "command", command: canonicalStop }] }],
            },
          }) + "\n";
        writeFileSync(claudePath, dedupJson, "utf-8");
        dedupTracker.markWritten(root, ".claude/settings.json", dedupJson);
        dedupTracker.freezeAfter(root);
        dedupTracker.finalizeAndRecord(root, {
          actor: "cli",
          entryPoint: "hooks-cli",
          action: "sync",
          failed: false,
        });
        const dedupFiles = tailEvidenceEvents(root, 10, "hook.registration").at(
          -1,
        )?.payload?.files as Array<Record<string, unknown>>;
        assert.deepEqual(dedupFiles[0]?.changes, [
          {
            hook_id: "post-turn-safety",
            change: "updated",
            fields: ["other"],
            moved: true,
          },
        ]);
      });
    });
  });
});
