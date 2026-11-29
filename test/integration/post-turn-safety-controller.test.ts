/**
 * Controller-root integration coverage for post-turn-safety.
 *
 * These cases use real independent Git repositories beneath one non-Git directory.
 * Use them to verify that a controller reports every configured project's findings without scanning unlisted workspaces.
 */
import { selectedHookPath, hookTreeRoot } from "../helpers/hook-entrypoint.js";
import { resolveExecutable } from "../helpers/restricted-consumer-env.js";
import { symlinkTestOptions } from "../helpers/symlink-capability.js";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import {
  installPostTurnHook,
  buildStopPayload,
  createCommittedRepo,
  FORCE_BASH3_ENV_KEY,
  TEST_API_TOKEN,
  withCommandShim,
  withTempController,
  writeFile,
  writePostTurnScanRoots,
  runHook,
  withTempRepo,
} from "./post-turn-safety-hook.helpers.js";

const POST_TURN_SCANNER_VARIANTS = [
  { displayName: "native scanner", forceBash3Fallback: "0" },
  { displayName: "Bash 3 compatibility scanner", forceBash3Fallback: "1" },
] as const;

const MANAGED_STOP_ENV = {
  GOAT_FLOW_HOOK_PROVIDER: "codex",
  GOAT_FLOW_HOOK_EVENT: "turn-stop",
  GOAT_FLOW_HOOK_PROVIDER_MODE: "managed",
  GOAT_FLOW_HOOK_ADAPTER_VERSION: "1",
  GOAT_FLOW_HOOK_RESULT_PROTOCOL: "goat-flow.hook-result.v1",
};

// Assert the hook returned a usable managed envelope, since an empty or failed response would leave the agent with no decision.
function assertManagedEnvelope(result: ReturnType<typeof runHook>) {
  assert.equal(result.status, 0, result.stderr);
  assert.notEqual(result.stdout.trim(), "", result.stderr);
  return JSON.parse(result.stdout);
}

describe("post-turn-safety hook: explicit non-Git controller roots", () => {
  it("uses directory identity when an alias keeps a different physical spelling", () => {
    withTempController(["child"], (controllerRoot, childRoots) => {
      const alias = join(controllerRoot, "child-alias");
      symlinkSync(
        childRoots.child,
        alias,
        process.platform === "win32" ? "junction" : "dir",
      );
      const preloadPath = join(controllerRoot, "preserve-alias.mjs");
      // Windows short paths can survive realpath while Git returns the long spelling.
      // Preserve a real alias here so both lookups still use the directory's actual file ID.
      writeFile(
        controllerRoot,
        "preserve-alias.mjs",
        `
import fs from "node:fs";
import { resolve } from "node:path";
import { syncBuiltinESMExports } from "node:module";
const alias = ${JSON.stringify(alias)};
const originalRealpath = fs.realpathSync;
const originalStat = fs.statSync;
const withoutIdentity = new URL(import.meta.url).searchParams.has("without-identity");
fs.realpathSync = (path, options) => {
  const physical = originalRealpath(path, options);
  return resolve(String(path)) === alias ? alias : physical;
};
fs.statSync = (path, options) => {
  const stat = originalStat(path, options);
  if (resolve(String(path)) === alias && options?.bigint && withoutIdentity) {
    return { ...stat, ino: 0n, isDirectory: () => stat.isDirectory() };
  }
  return stat;
};
syncBuiltinESMExports();
`,
      );
      const nodeOptions = [
        process.env.NODE_OPTIONS,
        `--import=${pathToFileURL(preloadPath).href}`,
      ]
        .filter(Boolean)
        .join(" ");
      const controllerUrl = pathToFileURL(
        join(hookTreeRoot(), "post-turn/controller.mjs"),
      ).href;
      const probe = `
import { isGitTopLevel } from ${JSON.stringify(controllerUrl)};
console.log(JSON.stringify({
  alias: isGitTopLevel(${JSON.stringify(alias)}),
  different: isGitTopLevel(${JSON.stringify(controllerRoot)}),
  missing: isGitTopLevel(${JSON.stringify(join(controllerRoot, "missing"))}),
  file: isGitTopLevel(${JSON.stringify(join(childRoots.child, "README.md"))}),
}));
`;
      for (const [withoutIdentity, expectedAlias] of [
        ["0", true],
        ["1", false],
      ] as const) {
        const result = spawnSync(
          process.execPath,
          ["--input-type=module", "-e", probe],
          {
            cwd: childRoots.child,
            encoding: "utf8",
            timeout: 5000,
            env: {
              ...process.env,
              NODE_OPTIONS:
                nodeOptions +
                (withoutIdentity === "1" ? "?without-identity" : ""),
            },
          },
        );
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(JSON.parse(result.stdout), {
          alias: expectedAlias,
          different: false,
          missing: false,
          file: false,
        });
      }
      writePostTurnScanRoots(controllerRoot, ["child-alias"]);
      const result = runHook(
        controllerRoot,
        { ...MANAGED_STOP_ENV, NODE_OPTIONS: nodeOptions },
        buildStopPayload("controller-alias", false),
      );
      const envelope = assertManagedEnvelope(result);
      assert.equal(envelope.outcome, "pass");
      assert.deepEqual(envelope.coverage, {
        status: "complete",
        attemptedUnits: 1,
        completedUnits: 1,
        skippedUnits: 0,
      });
    });
  });

  it("identifies a started controller child result overflow without claiming startup failure", () => {
    withTempController(["child"], (controllerRoot, childRoots) => {
      writeFile(
        childRoots.child,
        "changed.php",
        "<<<<<<< HEAD\nfirst\n=======\nsecond\n>>>>>>> branch\n",
      );
      installPostTurnHook(
        controllerRoot,
        'process.stdout.write("x".repeat(70000));',
      );
      // Launch only this disposable controller; its children and retry state remain inside the fixture tree.
      // It spawns the controller through Node.
      const launchController = (turnId: string) =>
        spawnSync(
          process.execPath,
          [
            selectedHookPath(
              join(controllerRoot, ".goat-flow/hooks/run-with-bash.mjs"),
            ),
            ".goat-flow/hooks/post-turn-safety.mjs",
            "codex:post-turn:goat-flow.hook-result.v1:turn-stop:1:75000",
          ],
          {
            cwd: controllerRoot,
            encoding: "utf8",
            timeout: 5000,
            input: JSON.stringify({
              hook_event_name: "Stop",
              session_id: "controller-output",
              turn_id: turnId,
              stop_hook_active: false,
            }),
          },
        );
      const overflowReply = launchController("result-overflow");
      assert.equal(overflowReply.error, undefined);
      assert.equal(overflowReply.status, 0, overflowReply.stderr);
      const overflow = JSON.parse(overflowReply.stdout);
      assert.equal(overflow.decision, "block");
      assert.match(
        overflow.reason,
        /Child safety scan exceeded its output limit/u,
      );
      assert.doesNotMatch(
        overflow.reason,
        /Child safety scan could not start/u,
      );
    });
  });

  for (const scannerVariant of POST_TURN_SCANNER_VARIANTS) {
    it(`aggregates clean configured repositories with the ${scannerVariant.displayName}`, () => {
      withTempController(["gruff-go", "gruff-php"], (controllerRoot) => {
        const result = runHook(
          controllerRoot,
          {
            ...MANAGED_STOP_ENV,
            [FORCE_BASH3_ENV_KEY]: scannerVariant.forceBash3Fallback,
          },
          buildStopPayload("controller-clean", false),
        );
        const envelope = assertManagedEnvelope(result);

        assert.equal(envelope.outcome, "pass");
        assert.deepEqual(envelope.coverage, {
          status: "complete",
          attemptedUnits: 2,
          completedUnits: 2,
          skippedUnits: 0,
        });
        assert.deepEqual(envelope.findings, []);
      });
    });
  }

  it("prefixes a child finding and keeps aggregate coverage complete", () => {
    withTempController(
      ["gruff-go", "gruff-php"],
      (controllerRoot, childRoots) => {
        writeFile(
          childRoots["gruff-php"],
          ".env",
          `API_KEY=${TEST_API_TOKEN}\n`,
        );

        const result = runHook(
          controllerRoot,
          MANAGED_STOP_ENV,
          buildStopPayload("controller-finding", false),
        );
        const envelope = assertManagedEnvelope(result);

        assert.equal(envelope.outcome, "block");
        assert.deepEqual(envelope.coverage, {
          status: "complete",
          attemptedUnits: 2,
          completedUnits: 2,
          skippedUnits: 0,
        });
        assert.ok(envelope.findings.length > 0);
        assert.equal(
          envelope.findings.every(
            (finding: { target: string }) =>
              finding.target === "gruff-php/.env",
          ),
          true,
        );
        assert.equal(result.stdout.includes(TEST_API_TOKEN), false);
      },
    );
  });

  it("preserves the direct shell status contract for controller findings", () => {
    withTempController(["gruff-go"], (controllerRoot, childRoots) => {
      writeFile(childRoots["gruff-go"], ".env", `API_KEY=${TEST_API_TOKEN}\n`);

      const result = runHook(controllerRoot);

      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /gruff-go\/\.env/u);
      assert.equal(result.stderr.includes(TEST_API_TOKEN), false);
    });
  });

  it("keeps one incomplete child visible in aggregate coverage", () => {
    withTempController(
      ["gruff-go", "gruff-php"],
      (controllerRoot, childRoots) => {
        writeFile(
          childRoots["gruff-php"],
          "binary.dat",
          Buffer.from([0, 98, 105, 110, 97, 114, 121, 10]),
        );

        const result = runHook(
          controllerRoot,
          MANAGED_STOP_ENV,
          buildStopPayload("controller-incomplete", false),
        );
        const envelope = assertManagedEnvelope(result);

        assert.equal(envelope.outcome, "incomplete");
        assert.deepEqual(envelope.coverage, {
          status: "partial",
          attemptedUnits: 2,
          completedUnits: 1,
          skippedUnits: 1,
        });
        assert.equal(envelope.findings[0].target, "gruff-php/binary.dat");
      },
    );
  });

  it("ends one unchanged child command failure only on its active re-entry", () => {
    withTempController(["gruff-go"], (controllerRoot) => {
      withCommandShim(
        resolveExecutable("git"),
        { when: { first: "diff" }, status: 70 },
        (shimEnvironment) => {
          const sessionIdentifier = "controller-command-failure";
          const firstResult = assertManagedEnvelope(
            runHook(
              controllerRoot,
              { ...MANAGED_STOP_ENV, ...shimEnvironment },
              buildStopPayload(sessionIdentifier, false),
            ),
          );
          assert.equal(firstResult.reasonCode, "coverage-incomplete");

          const repeatedResult = assertManagedEnvelope(
            runHook(
              controllerRoot,
              { ...MANAGED_STOP_ENV, ...shimEnvironment },
              buildStopPayload(sessionIdentifier, true),
            ),
          );
          assert.equal(repeatedResult.outcome, "incomplete");
          assert.equal(repeatedResult.reasonCode, "bounded-reentry-ended");

          const nextResult = assertManagedEnvelope(
            runHook(
              controllerRoot,
              { ...MANAGED_STOP_ENV, ...shimEnvironment },
              buildStopPayload(sessionIdentifier, true),
            ),
          );
          assert.equal(nextResult.reasonCode, "coverage-incomplete");
        },
      );
    });
  });

  it("ends an exhausted child re-entry on a legacy host with no provider adapter", () => {
    withTempController(["gruff-go"], (controllerRoot) => {
      withCommandShim(
        resolveExecutable("git"),
        { when: { first: "diff" }, status: 70 },
        (shimEnvironment) => {
          const sessionIdentifier = "controller-legacy-reentry";
          const firstResult = runHook(
            controllerRoot,
            shimEnvironment,
            buildStopPayload(sessionIdentifier, false),
          );
          assert.equal(firstResult.status, 2, firstResult.stderr);
          assert.match(firstResult.stderr, /controller scan incomplete/u);

          // Without the adapter the controller must end its own cycle, or the turn never stops.
          const repeatedResult = runHook(
            controllerRoot,
            shimEnvironment,
            buildStopPayload(sessionIdentifier, true),
          );
          assert.equal(repeatedResult.status, 0, repeatedResult.stderr);
          assert.match(repeatedResult.stderr, /ending repeated Stop/u);
          assert.doesNotMatch(
            repeatedResult.stderr,
            /controller scan incomplete/u,
          );
        },
      );
    });
  });

  it("keeps an invalid configured root failure at project scope", () => {
    withTempController([], (controllerRoot) => {
      writePostTurnScanRoots(controllerRoot, ["kid"]);

      const result = runHook(
        controllerRoot,
        MANAGED_STOP_ENV,
        buildStopPayload("controller-synthetic-target", false),
      );
      const envelope = assertManagedEnvelope(result);

      assert.equal(envelope.outcome, "incomplete");
      assert.equal(envelope.findings.length, 1);
      assert.equal(envelope.findings[0].target, "project");

      // The direct-shell path must name the root failure without inventing a child scan.
      const directResult = runHook(
        controllerRoot,
        {},
        buildStopPayload("controller-synthetic-target-direct", false),
      );
      assert.equal(directResult.status, 2, directResult.stderr);
      assert.match(directResult.stderr, /git repository root unavailable/u);
      assert.doesNotMatch(directResult.stderr, /post-turn-safety: kid:/u);
    });
  });

  it("keeps an escaping configured root fail closed", () => {
    withTempController([], (controllerRoot) => {
      writePostTurnScanRoots(controllerRoot, ["../outside"]);

      const result = runHook(
        controllerRoot,
        MANAGED_STOP_ENV,
        buildStopPayload("controller-escaping-root", false),
      );
      const envelope = assertManagedEnvelope(result);

      assert.equal(envelope.outcome, "incomplete");
      assert.equal(envelope.reasonCode, "coverage-incomplete");
      assert.equal(envelope.findings[0].target, "project");
    });
  });

  it("keeps a configured non-Git directory fail closed", () => {
    withTempController([], (controllerRoot) => {
      mkdirSync(join(controllerRoot, "notes"));
      writeFile(controllerRoot, "notes/readme.txt", "not a repository\n");
      writePostTurnScanRoots(controllerRoot, ["notes"]);

      const result = runHook(
        controllerRoot,
        MANAGED_STOP_ENV,
        buildStopPayload("controller-non-git-root", false),
      );
      const envelope = assertManagedEnvelope(result);

      assert.equal(envelope.outcome, "incomplete");
      assert.equal(envelope.reasonCode, "coverage-incomplete");
      assert.equal(envelope.findings[0].target, "project");
    });
  });

  // A missing link privilege must not skip ordinary controller boundary coverage.
  for (const includeLink of [false, true]) {
    it(
      `does not discover unlisted repositories (symlink=${includeLink})`,
      includeLink ? symlinkTestOptions() : {},
      () => {
        withTempController(["gruff-go"], (controllerRoot, childRoots) => {
          const nestedRoot = join(controllerRoot, "group", "nested-repo");
          mkdirSync(nestedRoot, { recursive: true });
          createCommittedRepo(nestedRoot);
          writeFile(nestedRoot, ".env", `API_KEY=${TEST_API_TOKEN}\n`);
          // The link variant checks alias discovery; ordinary unlisted repositories remain covered without link privileges.
          if (includeLink)
            symlinkSync(
              childRoots["gruff-go"],
              join(controllerRoot, "linked-repo"),
              "dir",
            );

          const result = runHook(
            controllerRoot,
            MANAGED_STOP_ENV,
            buildStopPayload("controller-boundary", false),
          );
          const envelope = assertManagedEnvelope(result);

          assert.equal(envelope.outcome, "pass");
          assert.deepEqual(envelope.coverage, {
            status: "complete",
            attemptedUnits: 1,
            completedUnits: 1,
            skippedUnits: 0,
          });
        });
      },
    );
  }

  it("scans a configured nested repository without discovering its siblings", () => {
    withTempController([], (controllerRoot) => {
      const nestedRoot = join(controllerRoot, "group", "nested-repo");
      const siblingRoot = join(controllerRoot, "sibling-repo");
      createCommittedRepo(nestedRoot);
      createCommittedRepo(siblingRoot);
      writeFile(nestedRoot, ".env", `API_KEY=${TEST_API_TOKEN}\n`);
      writeFile(siblingRoot, ".env", `API_KEY=${TEST_API_TOKEN}\n`);
      writePostTurnScanRoots(controllerRoot, ["group/nested-repo"]);

      const result = runHook(
        controllerRoot,
        MANAGED_STOP_ENV,
        buildStopPayload("controller-explicit-nested", false),
      );
      const envelope = assertManagedEnvelope(result);

      assert.equal(envelope.outcome, "block");
      assert.deepEqual(envelope.coverage, {
        status: "complete",
        attemptedUnits: 1,
        completedUnits: 1,
        skippedUnits: 0,
      });
      assert.equal(envelope.findings[0].target, "group/nested-repo/.env");
      assert.doesNotMatch(result.stdout, /sibling-repo/u);
    });
  });

  it("accepts quoted controller and scan-root keys", () => {
    withTempController(["gruff-go"], (controllerRoot, childRoots) => {
      writeFile(childRoots["gruff-go"], ".env", `API_KEY=${TEST_API_TOKEN}\n`);
      writeFile(
        controllerRoot,
        ".goat-flow/config.yaml",
        [
          '"hooks":',
          '  "post-turn-safety":',
          '    "enabled": true',
          '    "scan-roots": ["gruff-go"]',
          "",
        ].join("\n"),
      );

      const envelope = assertManagedEnvelope(
        runHook(
          controllerRoot,
          MANAGED_STOP_ENV,
          buildStopPayload("controller-quoted-keys", false),
        ),
      );

      assert.equal(envelope.outcome, "block");
      assert.equal(envelope.findings[0].target, "gruff-go/.env");
    });
  });

  it("scans roots written with valid YAML hexadecimal and Unicode escapes", () => {
    withTempController(["gruff-go"], (controllerRoot, childRoots) => {
      writeFile(childRoots["gruff-go"], ".env", `API_KEY=${TEST_API_TOKEN}\n`);
      for (const root of [
        '"\\x67ruff-go"',
        '"\\U00000067ruff-go"',
        '"\\u0067ruff-go"',
      ]) {
        writeFile(
          controllerRoot,
          ".goat-flow/config.yaml",
          `hooks: { post-turn-safety: { enabled: true, scan-roots: [${root}] } }\n`,
        );
        const envelope = assertManagedEnvelope(
          runHook(
            controllerRoot,
            MANAGED_STOP_ENV,
            buildStopPayload(`controller-yaml-${root}`, false),
          ),
        );
        assert.equal(envelope.outcome, "block", root);
        assert.equal(envelope.findings[0].target, "gruff-go/.env", root);
      }
    });
  });

  it("scans a child configured through a flow-style hooks mapping", () => {
    withTempController(["gruff-go"], (controllerRoot, childRoots) => {
      writeFile(childRoots["gruff-go"], ".env", `API_KEY=${TEST_API_TOKEN}\n`);
      writeFile(
        controllerRoot,
        ".goat-flow/config.yaml",
        'hooks: { "post-turn-safety": { enabled: true, "scan-roots": ["gruff-go"] } }\n',
      );

      const envelope = assertManagedEnvelope(
        runHook(
          controllerRoot,
          MANAGED_STOP_ENV,
          buildStopPayload("controller-flow-hooks-mapping", false),
        ),
      );

      assert.equal(envelope.outcome, "block");
      assert.equal(envelope.findings[0].target, "gruff-go/.env");
    });
  });

  it("scans a child configured through a flow-style hook entry", () => {
    withTempController(["gruff-go"], (controllerRoot, childRoots) => {
      writeFile(childRoots["gruff-go"], ".env", `API_KEY=${TEST_API_TOKEN}\n`);
      writeFile(
        controllerRoot,
        ".goat-flow/config.yaml",
        [
          "version: 1",
          "hooks:",
          '  post-turn-safety: { enabled: true, scan-roots: ["gruff-go"] }',
          "",
        ].join("\n"),
      );

      const envelope = assertManagedEnvelope(
        runHook(
          controllerRoot,
          MANAGED_STOP_ENV,
          buildStopPayload("controller-flow-hook-entry", false),
        ),
      );

      assert.equal(envelope.outcome, "block");
      assert.equal(envelope.findings[0].target, "gruff-go/.env");
    });
  });

  it("keeps a deciding later-child finding visible through the findings cap", () => {
    withTempController(
      ["gruff-go", "gruff-php"],
      (controllerRoot, childRoots) => {
        for (let index = 0; index < 20; index += 1) {
          writeFile(
            childRoots["gruff-go"],
            `binary-${index}.dat`,
            Buffer.from([0, 98, 105, 110, index, 10]),
          );
        }
        writeFile(
          childRoots["gruff-php"],
          ".env",
          `API_KEY=${TEST_API_TOKEN}\n`,
        );

        const envelope = assertManagedEnvelope(
          runHook(
            controllerRoot,
            MANAGED_STOP_ENV,
            buildStopPayload("controller-capped-block", false),
          ),
        );

        assert.equal(envelope.outcome, "block");
        assert.ok(envelope.findings.length <= 20);
        assert.equal(
          envelope.findings.some(
            (finding: { target: string }) =>
              finding.target === "gruff-php/.env",
          ),
          true,
          "the finding that caused the block must survive the cap",
        );
      },
    );
  });

  it("keeps a nested controller scoped to its configured child repositories", () => {
    withTempRepo((outerRepository) => {
      const controllerRoot = join(outerRepository, "controller");
      const childRoot = join(controllerRoot, "gruff-go");
      createCommittedRepo(childRoot);
      writeFile(childRoot, ".env", `API_KEY=${TEST_API_TOKEN}\n`);
      writePostTurnScanRoots(controllerRoot, ["gruff-go"]);

      const envelope = assertManagedEnvelope(
        runHook(
          controllerRoot,
          MANAGED_STOP_ENV,
          buildStopPayload("controller-inside-unrelated-git", false),
        ),
      );

      assert.equal(envelope.outcome, "block");
      assert.deepEqual(envelope.coverage, {
        status: "complete",
        attemptedUnits: 1,
        completedUnits: 1,
        skippedUnits: 0,
      });
      assert.equal(envelope.findings[0].target, "gruff-go/.env");
    });
  });

  it("does not partially scan a mixed valid and non-Git root list", () => {
    withTempController(["gruff-go"], (controllerRoot, childRoots) => {
      mkdirSync(join(controllerRoot, "notes"));
      writeFile(controllerRoot, "notes/readme.txt", "not a repository\n");
      writeFile(childRoots["gruff-go"], ".env", `API_KEY=${TEST_API_TOKEN}\n`);
      writePostTurnScanRoots(controllerRoot, ["gruff-go", "notes"]);

      const result = runHook(
        controllerRoot,
        MANAGED_STOP_ENV,
        buildStopPayload("controller-mixed-invalid", false),
      );
      const envelope = assertManagedEnvelope(result);

      assert.equal(envelope.outcome, "incomplete");
      assert.deepEqual(envelope.coverage, {
        status: "none",
        attemptedUnits: 1,
        completedUnits: 0,
        skippedUnits: 1,
      });
      assert.doesNotMatch(result.stdout, /gruff-go\/\.env/u);
    });
  });

  it("retains the fail-closed root result when scan roots are absent", () => {
    withTempController([], (controllerRoot) => {
      const ordinaryDirectory = join(controllerRoot, "notes");
      mkdirSync(ordinaryDirectory);
      writeFile(controllerRoot, "notes/readme.txt", "not a repository\n");

      const result = runHook(
        controllerRoot,
        MANAGED_STOP_ENV,
        buildStopPayload("controller-empty", false),
      );
      const envelope = assertManagedEnvelope(result);

      assert.equal(envelope.outcome, "incomplete");
      assert.deepEqual(envelope.coverage, {
        status: "none",
        attemptedUnits: 1,
        completedUnits: 0,
        skippedUnits: 1,
      });
      assert.match(
        envelope.findings[0].message,
        /Git repository root could not be opened/u,
      );
    });
  });
});

describe("post-turn-safety hook: controller binary coverage gaps", () => {
  // A GLB header: its NUL bytes make each child report the asset as an unscannable binary.
  const glbBytes = Buffer.from([103, 108, 84, 70, 2, 0, 0, 0]);
  // Require a managed envelope so replay assertions cannot mistake an empty successful exit for a clean result.
  const managedStop = (
    controllerRoot: string,
    sessionId: string,
    isActive: boolean,
  ) =>
    assertManagedEnvelope(
      runHook(
        controllerRoot,
        MANAGED_STOP_ENV,
        buildStopPayload(sessionId, isActive),
      ),
    );

  it("ends a controller replay only when every non-pass root is an unchanged binary gap", () => {
    withTempController(["clean", "assets"], (controllerRoot, childRoots) => {
      writeFile(childRoots.assets as string, "asset.glb", glbBytes);
      const envelopes = [false, true, true].map((isActive) =>
        managedStop(controllerRoot, "controller-binary", isActive),
      );
      assert.deepEqual(
        envelopes.map((envelope) => envelope.reasonCode),
        [
          "coverage-incomplete",
          "coverage-gap-reentry-ended",
          "coverage-gap-reentry-ended",
        ],
      );
      // Every Stop in the replay reports the same partial coverage: two units tried, one skipped.
      for (const [stop, envelope] of envelopes.entries()) {
        assert.equal(envelope.outcome, "incomplete", `stop ${stop}`);
        assert.deepEqual(
          envelope.coverage,
          {
            status: "partial",
            attemptedUnits: 2,
            completedUnits: 1,
            skippedUnits: 1,
          },
          `stop ${stop}`,
        );
      }

      const direct = [false, true].map((isActive) =>
        runHook(
          controllerRoot,
          {},
          buildStopPayload("controller-direct", isActive),
        ),
      );
      assert.deepEqual(
        direct.map((result) => result.status),
        [2, 0],
        String(direct[1]?.stderr),
      );
      assert.match(
        String(direct[1]?.stderr),
        /assets\/asset\.glb: binary untracked path not scanned/u,
      );
      assert.match(
        String(direct[1]?.stderr),
        /ending repeated Stop after unchanged coverage gap/u,
      );
    });
  });

  it("reports a sibling binary gap and requires its own block after repairing the finding", () => {
    withTempController(["assets", "blocked"], (controllerRoot, childRoots) => {
      writeFile(childRoots.assets as string, "asset.glb", glbBytes);
      writeFile(
        childRoots.blocked as string,
        "settings.env",
        `API_KEY=${TEST_API_TOKEN}\n`,
      );
      const blocked = managedStop(controllerRoot, "controller-sibling", false);
      assert.equal(blocked.outcome, "block");
      assert.equal(blocked.findings[0].target, "blocked/settings.env");
      // The user must also see the binary asset in the other root listed, not only the token that caused the block.
      assert.ok(
        blocked.findings.some(
          (finding: { target: string; code: string }) =>
            finding.target === "assets/asset.glb" &&
            finding.code === "coverage-gap",
        ),
      );
      // The agent fixes the token; the binary must now block once on its own before an unchanged retry may release it.
      writeFile(childRoots.blocked as string, "settings.env", "MODE=local\n");
      assert.equal(
        managedStop(controllerRoot, "controller-sibling", true).reasonCode,
        "coverage-incomplete",
      );
      assert.equal(
        managedStop(controllerRoot, "controller-sibling", true).reasonCode,
        "coverage-gap-reentry-ended",
      );
    });
  });

  it("keeps the controller blocking when another root has a finding or the root set changes", () => {
    withTempController(["first", "second"], (controllerRoot, childRoots) => {
      writeFile(childRoots.first as string, "asset.glb", glbBytes);
      managedStop(controllerRoot, "controller-mixed", false);
      writeFile(
        childRoots.second as string,
        "settings.env",
        `API_KEY=${TEST_API_TOKEN}\n`,
      );
      const blocked = managedStop(controllerRoot, "controller-mixed", true);
      assert.equal(blocked.outcome, "block");
      assert.equal(blocked.reasonCode, "policy-blocked");

      // A newly configured root has no replay record, so its gap blocks the whole aggregate once.
      writeFile(childRoots.second as string, "settings.env", "MODE=local\n");
      createCommittedRepo(join(controllerRoot, "third"));
      writeFile(join(controllerRoot, "third"), "model.glb", glbBytes);
      writePostTurnScanRoots(controllerRoot, ["first", "second", "third"]);
      const changed = managedStop(controllerRoot, "controller-mixed", true);
      assert.equal(changed.outcome, "incomplete");
      assert.equal(changed.reasonCode, "coverage-incomplete");
      assert.equal(
        managedStop(controllerRoot, "controller-mixed", true).reasonCode,
        "coverage-gap-reentry-ended",
      );
    });
  });
});
