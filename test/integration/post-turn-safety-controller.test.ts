/**
 * Controller-root integration coverage for post-turn-safety.
 *
 * These cases use real independent Git repositories beneath one non-Git directory.
 * They check that Stop combines results from configured roots, prioritizes blocking findings and leaves unlisted workspaces alone.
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
  launchRegisteredStop,
  TEST_API_TOKEN,
  withCommandShim,
  withTempController,
  writeFile,
  writePostTurnScanRoots,
  runHook,
  withTempRepo,
  writeUnmergedFile,
  BINARY_GLB_HEADER,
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
  it("summarizes unmerged files once across roots and keeps binary and blocking results", () => {
    withTempController(["app", "docs", "assets"], (root, children) => {
      const content = "<<<<<<< ours\nleft\n=======\nright\n>>>>>>> theirs\n";
      writeUnmergedFile(children.app, "README.md", content);
      writeUnmergedFile(children.docs, "README.md", content);
      // Collect the controller verdict after each edit to its independent repositories.
      const run = () =>
        runHook(
          root,
          MANAGED_STOP_ENV,
          buildStopPayload("merge-controller", false),
        );
      const merge = assertManagedEnvelope(run());
      assert.equal(merge.outcome, "advisory");
      assert.equal(merge.coverage.completedUnits, 3);
      assert.equal(merge.findings.length, 1);
      assert.match(merge.findings[0].message, /2 unmerged files/u);
      const direct = runHook(root);
      assert.equal(direct.status, 0, direct.stderr);
      assert.equal((direct.stderr.match(/2 unmerged files/gu) ?? []).length, 1);

      writeFile(children.app, "icon.glb", BINARY_GLB_HEADER);
      writeFile(children.assets, "scene.glb", BINARY_GLB_HEADER);
      const limited = assertManagedEnvelope(run());
      assert.equal(limited.reasonCode, "binary-checks-completed");
      assert.equal(limited.binaryFilesChecked, 2);
      assert.equal(limited.coverage.skippedUnits, 2);
      assert.match(limited.findings[0].message, /2 unmerged files/u);
      const mixed = runHook(root);
      assert.equal(mixed.status, 0, mixed.stderr);
      assert.match(mixed.stderr, /2 binary files checked.*2 unmerged files/u);

      writeFile(children.docs, "notes.txt", `safe\n${TEST_API_TOKEN}\n`);
      const blocked = assertManagedEnvelope(run());
      assert.equal(blocked.outcome, "block");
      assert.equal(blocked.findings[0].target, "docs/notes.txt");
      assert.match(blocked.findings[0].message, /API token.*line 2/u);
      assert.ok(!JSON.stringify(blocked).includes(TEST_API_TOKEN));

      writeFile(
        children.docs,
        "notes.txt",
        "ordinary text exceeding the test limit\n",
      );
      const incomplete = assertManagedEnvelope(
        runHook(
          root,
          { ...MANAGED_STOP_ENV, GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES: "16" },
          buildStopPayload("merge-controller", false),
        ),
      );
      assert.equal(incomplete.outcome, "incomplete");
      assert.equal(incomplete.reasonCode, "coverage-incomplete");
    });
  });

  it("tells the claude owner about credentials found in child repositories", () => {
    withTempController(["app", "docs"], (root, children) => {
      installPostTurnHook(root);
      const conflict = "<<<<<<< ours\nleft\n=======\nright\n>>>>>>> theirs\n";
      writeFile(children.app, "notes.txt", conflict);
      const conflictOnly = launchRegisteredStop(root, "claude");
      assert.equal(conflictOnly.status, 2);
      assert.equal(conflictOnly.stdout, "");

      writeFile(children.docs, "guide.txt", `${TEST_API_TOKEN}\n`);
      for (const active of [false, true]) {
        const { status, stdout, stderr } = launchRegisteredStop(
          root,
          "claude",
          active,
        );
        assert.equal(status, 2);
        assert.ok(!(stdout + stderr).includes(TEST_API_TOKEN));
        assert.match(
          JSON.parse(stdout).systemMessage,
          /in docs\/guide\.txt\. .*revoke or rotate/iu,
        );
        assert.match(stderr, /app\/notes\.txt/u);
      }

      writeFile(children.app, "key.txt", `${TEST_API_TOKEN}\n`);
      const both = launchRegisteredStop(root, "claude");
      assert.match(
        JSON.parse(both.stdout).systemMessage,
        /in app\/key\.txt and 1 other file\. /u,
      );
      // A terminal run has no owner channel, so stdout stays empty.
      assert.equal(runHook(root).stdout, "");
    });
  });

  it("shows the codex owner a child credential behind another root's conflicts", () => {
    withTempController(["app", "docs"], (root, children) => {
      installPostTurnHook(root);
      for (let index = 10; index < 30; index += 1)
        writeFile(
          children.app,
          `a${index}.txt`,
          "<<<<<<< ours\nleft\n=======\nright\n>>>>>>> theirs\n",
        );
      writeFile(children.docs, "guide.txt", `${TEST_API_TOKEN}\n`);
      const { decision, reason } = JSON.parse(
        launchRegisteredStop(root, "codex").stdout,
      );
      assert.equal(decision, "block");
      assert.match(reason, /docs\/guide\.txt.*revoke or rotate/iu);
    });
  });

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
      // An alias can identify the same Git root only when the host supplies reliable directory identity.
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
      // Each call spawns only this disposable controller through the Node launcher; its children and retry state remain inside the fixture tree.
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

  // Run the same configured projects through each scanner variant to compare what the controller reports.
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

  it("hides a child repository folder name that could be a credential", () => {
    withTempController([TEST_API_TOKEN], (root, children) => {
      installPostTurnHook(root);
      writeFile(children[TEST_API_TOKEN], "src/key.txt", `${TEST_API_TOKEN}\n`);
      const { status, stdout, stderr } = launchRegisteredStop(root, "claude");
      assert.equal(status, 2);
      assert.ok(!(stdout + stderr).includes(TEST_API_TOKEN));
      for (const message of [JSON.parse(stdout).systemMessage, stderr])
        assert.match(message, /\[redacted path\]\/src\/key\.txt/u);
    });
  });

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
        assert.equal(envelope.findings[0].target, "gruff-php");
        assert.equal(envelope.binaryFilesChecked, 1);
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
      // Each valid YAML spelling must reach the same project and report its finding at Stop.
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
        // Both roots block. The first also has enough distinct coverage gaps to fill the entire reply.
        writeFile(
          childRoots["gruff-go"],
          "notes.txt",
          "<<<<<<< HEAD\nleft\n=======\nright\n>>>>>>> topic\n",
        );
        // Fill the reply with coverage gaps in the first project to test whether the second project's blocking finding still appears.
        for (let index = 0; index < 20; index += 1) {
          writeFile(
            childRoots["gruff-go"],
            `large-${index}.txt`,
            "x".repeat(129),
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
            {
              ...MANAGED_STOP_ENV,
              GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES: "128",
            },
            buildStopPayload("controller-capped-block", false),
          ),
        );

        assert.equal(envelope.outcome, "block");
        assert.equal(envelope.findings.length, 20);
        // The credential leads even though its project is configured second.
        assert.equal(envelope.findings[0].target, "gruff-php/.env");
        assert.equal(envelope.findings[1].target, "gruff-go/notes.txt");
        assert.equal(envelope.findings.at(-1).code, "coverage-gap");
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

describe("post-turn-safety hook: controller binary checks", () => {
  // A GLB header: its NUL bytes make each child report the asset as a binary.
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

  it(
    "keeps long binary warning targets within the managed output budget",
    { skip: process.platform !== "linux" },
    () => {
      // A single Linux path can fit on disk yet exceed the space available per warning when the controller fills its reply.
      const name = [...Array(17).fill("a".repeat(196)), "assets"].join("/");
      withTempController([name], (root, children) => {
        writeFile(children[name] as string, "asset.glb", glbBytes);
        const result = managedStop(root, "long-root", false);
        assert.equal(result.reasonCode, "binary-checks-completed");
        assert.equal(result.binaryFilesChecked, 1);
        assert.equal(result.summary, undefined);
        assert.equal(result.findings.length, 1);
        assert.equal(result.findings[0].code, "binary-checked");
        assert.equal(result.findings[0].target, "scan root 1");
        // Repeat the actual warning up to the row limit to check its serialized size without creating 20 repositories.
        const fullReply = {
          ...result,
          findings: Array(20).fill(result.findings[0]),
        };
        assert.ok(Buffer.byteLength(JSON.stringify(fullReply)) <= 64 * 1024);
      });
    },
  );

  it("warns when each root passes or completes its binary checks", () => {
    withTempController(["clean", "assets"], (controllerRoot, childRoots) => {
      writeFile(childRoots.assets as string, "asset.glb", glbBytes);
      const envelopes = [false, true, true].map((isActive) =>
        managedStop(controllerRoot, "controller-binary", isActive),
      );
      assert.deepEqual(
        envelopes.map((envelope) => envelope.reasonCode),
        [
          "binary-checks-completed",
          "binary-checks-completed",
          "binary-checks-completed",
        ],
      );
      // Every Stop in the replay reports the same partial coverage: two units tried, one skipped.
      for (const [stop, envelope] of envelopes.entries()) {
        assert.equal(envelope.outcome, "incomplete", `stop ${stop}`);
        assert.equal(envelope.binaryFilesChecked, 1, `stop ${stop}`);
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
        [0, 0],
        String(direct[1]?.stderr),
      );
      assert.match(
        String(direct[1]?.stderr),
        /1 binary file checked for embedded secrets/u,
      );
    });
  });

  // The test writes a preload script that makes Git fail in one root. Completing the other root's binary check must still allow one retry.
  it("keeps a sibling command failure recoverable beside a completed binary check", () => {
    withTempController(["assets", "broken"], (controllerRoot, childRoots) => {
      writeFile(childRoots.assets as string, "asset.glb", glbBytes);
      // Fail Git only inside the broken child. The asset scan uses the real Git command.
      const preload = join(controllerRoot, "fail-one-root.mjs");
      writeFile(
        controllerRoot,
        "fail-one-root.mjs",
        `
        import cp from "node:child_process";
        import { basename } from "node:path";
        import { syncBuiltinESMExports } from "node:module";
        const run = cp.spawnSync;
        if (basename(process.cwd()) === "broken") {
          cp.spawnSync = (command, args, options) =>
            command === "git" && args[0] === "diff"
              ? { status: 70, stdout: "", stderr: "failed" }
              : run(command, args, options);
          syncBuiltinESMExports();
        }
      `,
      );
      const env = {
        ...MANAGED_STOP_ENV,
        NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`,
      };
      /** Return the controller envelope for the initial Stop or its active retry. */
      const stop = (active: boolean) =>
        assertManagedEnvelope(
          runHook(controllerRoot, env, buildStopPayload("mixed-retry", active)),
        );
      const first = stop(false);
      assert.equal(first.reasonCode, "coverage-incomplete");
      assert.equal(first.execution.failureClass, "infrastructure");
      assert.ok(first.findings.some((item) => item.code === "binary-checked"));
      const terminal = stop(true);
      assert.equal(terminal.reasonCode, "bounded-reentry-ended");
      assert.equal(terminal.outcome, "incomplete");
      assert.equal(terminal.binaryFilesChecked, undefined);
    });
  });

  // The test writes a child hook that reports a pass alongside a blocking finding. The controller must reject that contradiction.
  it("rejects a contradictory pass beside a completed binary check", () => {
    withTempController(["assets", "broken"], (controllerRoot, childRoots) => {
      writeFile(childRoots.assets as string, "asset.glb", glbBytes);
      writeFile(
        childRoots.broken as string,
        "settings.env",
        `API_KEY=${TEST_API_TOKEN}\n`,
      );
      installPostTurnHook(
        controllerRoot,
        `const write = process.stdout.write.bind(process.stdout);
         process.stdout.write = (chunk) => write(String(chunk)
           .replace('"outcome":"block"', '"outcome":"pass"')
           .replace('"reasonCode":"policy-blocked"', '"reasonCode":"completed-clean"'));`,
      );
      const direct = spawnSync(
        process.execPath,
        [join(controllerRoot, ".goat-flow/hooks/post-turn-safety.mjs")],
        { cwd: controllerRoot, encoding: "utf8", input: "" },
      );
      assert.equal(direct.status, 2, direct.stderr);
      assert.match(
        direct.stderr,
        /broken: Child safety scan did not return a valid result/u,
      );
      assert.doesNotMatch(direct.stderr, /No action required/u);
    });
  });

  it("prioritises a sibling finding and warns only after repair", () => {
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
      // The other root retains its limited diagnostics without implying overall success.
      assert.ok(
        blocked.findings.some(
          (finding: { target: string; code: string }) =>
            finding.target === "assets" && finding.code === "binary-checked",
        ),
      );
      writeFile(childRoots.blocked as string, "settings.env", "MODE=local\n");
      assert.equal(
        managedStop(controllerRoot, "controller-sibling", true).reasonCode,
        "binary-checks-completed",
      );
    });
  });

  it("rescans added roots and counts identical paths separately across repositories", () => {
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

      // A second asset with the same relative path belongs to a different repository.
      writeFile(childRoots.second as string, "settings.env", "MODE=local\n");
      createCommittedRepo(join(controllerRoot, "third"));
      writeFile(join(controllerRoot, "third"), "asset.glb", glbBytes);
      writePostTurnScanRoots(controllerRoot, [
        "first",
        "second",
        "third",
        "./first",
      ]);
      const changed = managedStop(controllerRoot, "controller-mixed", true);
      assert.equal(changed.coverage.attemptedUnits, 3);
      assert.equal(changed.outcome, "incomplete");
      assert.equal(changed.reasonCode, "binary-checks-completed");
      assert.equal(changed.binaryFilesChecked, 2);
      writeFile(
        childRoots.second as string,
        "large.txt",
        "x".repeat(1_048_577),
      );
      const mixed = managedStop(controllerRoot, "controller-mixed", false);
      assert.equal(mixed.reasonCode, "coverage-incomplete");
      assert.equal(mixed.binaryFilesChecked, undefined);
      assert.equal(mixed.findings[0].target, "second/large.txt");
    });
  });
});
