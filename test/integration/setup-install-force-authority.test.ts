/**
 * Proof that install authority stays as narrow as the user made it.
 *
 * Four authorities exist: a named path, all managed conflicts, the bare alias for the second, and named user-owned
 * replacement. Each fixture checks both halves, what the authority permits and the neighbouring content it must
 * leave alone, because an override that quietly widens is the failure this suite exists to prevent.
 *
 * These run the public CLI against disposable targets, so the assertions are about the user's project after the
 * command, never about internal state.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  cpSync,
  lstatSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  dispatchCommand,
  promptMenuCommand,
} from "../../src/cli/cli-handlers.js";
import { parseCLIArgs } from "../../src/cli/cli-parser.js";

import {
  PROJECT_ROOT,
  makeTempProject,
  recordStaleBaselineHashes,
  runCliInstaller,
} from "./setup-install.helpers.js";

/** Two managed READMEs whose templates are independent, so one conflict cannot mask the other. */
const FIRST_CONFLICT_PATH = ".goat-flow/logs/quality/README.md";
const SECOND_CONFLICT_PATH = ".goat-flow/logs/review/README.md";

/** A seeded user-owned policy file, the only ownership `--force-user-owned` can reach. */
const USER_OWNED_PATH = ".goat-flow/security-policy.md";

/** User configuration is migrated in place but has no package template that force may replace. */
const NON_REPLACEABLE_USER_PATH = ".goat-flow/config.yaml";

/** One preview row as the JSON contract publishes it. */
interface PreviewRow {
  path: string;
  ownership: string;
  state: string;
  authority: string;
}

/** A disposable target holding two managed conflicts and one edited user-owned file. */
interface ConflictedTarget {
  projectPath: string;
  localBytes: string;
  userOwnedBytes: string;
}

let conflictedSeedPath: string | undefined;

/**
 * Install Codex once, then create two managed conflicts and one edited user-owned file, and give each case a copy.
 * Use as the shared starting point so each authority is measured against identical state.
 * This writes into disposable targets created by `makeTempProject`; each case mutates only its own copy.
 *
 * @returns the copied target root plus the exact bytes each unauthorized path must still hold
 */
function conflictedTarget(): ConflictedTarget {
  const localBytes = "local bytes under a changed template\n";
  const userOwnedBytes = "# Team security policy\n\nKeep this rule.\n";
  if (conflictedSeedPath === undefined) {
    const seedPath = makeTempProject();
    const firstInstall = runCliInstaller(seedPath, "--agent", "codex");
    assert.equal(
      firstInstall.status,
      0,
      firstInstall.stderr || firstInstall.stdout,
    );

    writeFileSync(join(seedPath, FIRST_CONFLICT_PATH), localBytes);
    writeFileSync(join(seedPath, SECOND_CONFLICT_PATH), localBytes);
    recordStaleBaselineHashes(seedPath, "codex", [
      FIRST_CONFLICT_PATH,
      SECOND_CONFLICT_PATH,
    ]);

    writeFileSync(join(seedPath, USER_OWNED_PATH), userOwnedBytes);
    conflictedSeedPath = seedPath;
  }

  const projectPath = makeTempProject();
  const directories: Array<{ path: string; mode: number }> = [];
  cpSync(conflictedSeedPath, projectPath, {
    recursive: true,
    errorOnExist: true,
    force: false,
    /** Recursive copies recreate directories with default modes; retain the seed's private permissions. */
    filter(source, destination) {
      const stats = lstatSync(source);
      if (stats.isDirectory()) {
        directories.push({ path: destination, mode: stats.mode & 0o777 });
      }
      return true;
    },
  });
  for (const { path, mode } of directories) chmodSync(path, mode);

  return { projectPath, localBytes, userOwnedBytes };
}

/** Read the dry-run rows for one target under the same authority apply would use. */
function previewRows(
  projectPath: string,
  ...authority: string[]
): PreviewRow[] {
  const preview = runCliInstaller(
    projectPath,
    "--agent",
    "codex",
    "--dry-run",
    "--format",
    "json",
    ...authority,
  );
  const report = JSON.parse(preview.stdout) as { files: PreviewRow[] };
  return report.files;
}

/** Read one row's authority decision, failing by path when the preview omits it. */
function authorityFor(rows: PreviewRow[], path: string): string {
  const row = rows.find((candidate) => candidate.path === path);
  assert.ok(row, `preview must list ${path}`);
  return row.authority;
}

describe("install force authority", () => {
  for (const answer of ["", "No", "Yes"]) {
    it(`menu install limits ${answer || "Return"} to the stated managed conflicts`, async (t) => {
      const target = conflictedTarget();
      const config = join(target.projectPath, NON_REPLACEABLE_USER_PATH);
      const originalConfig = readFileSync(config);
      const answers = ["2", target.projectPath, "codex", answer];
      const questions: string[] = [];
      t.mock.method(console, "log", () => {});
      const options = await promptMenuCommand(parseCLIArgs(["menu"]), {
        /** Record the menu prompt and return the next scripted answer. */
        async question(prompt) {
          questions.push(prompt);
          const next = answers.shift();
          assert.ok(next !== undefined, `Unexpected prompt: ${prompt}`);
          return next;
        },
      });
      assert.equal(
        questions.at(-1),
        "Replace all conflicting managed files and discard their local edits? [y/N] ",
      );
      assert.equal(options.command, "install");
      assert.equal(options.projectPath, target.projectPath);
      assert.equal(options.agent, "codex");

      if (answer === "Yes") {
        await dispatchCommand(options);
      } else {
        await assert.rejects(dispatchCommand(options), /--force-path/u);
      }
      for (const [path, template] of [
        [FIRST_CONFLICT_PATH, "quality-readme.md"],
        [SECOND_CONFLICT_PATH, "review-readme.md"],
      ] as const) {
        const expected =
          answer === "Yes"
            ? readFileSync(
                join(PROJECT_ROOT, "workflow/setup/reference", template),
                "utf8",
              )
            : target.localBytes;
        assert.equal(
          readFileSync(join(target.projectPath, path), "utf8"),
          expected,
          path,
        );
      }
      assert.equal(
        readFileSync(join(target.projectPath, USER_OWNED_PATH), "utf8"),
        target.userOwnedBytes,
      );
      assert.deepEqual(readFileSync(config), originalConfig);
    });
  }

  it("withholds every conflict when no authority is supplied", () => {
    const target = conflictedTarget();

    const rows = previewRows(target.projectPath);
    assert.equal(authorityFor(rows, FIRST_CONFLICT_PATH), "withheld");
    assert.equal(authorityFor(rows, SECOND_CONFLICT_PATH), "withheld");

    const blocked = runCliInstaller(target.projectPath, "--agent", "codex");
    assert.notEqual(blocked.status, 0);
    assert.match(blocked.stderr, /--force-path/u);
    assert.equal(
      readFileSync(join(target.projectPath, FIRST_CONFLICT_PATH), "utf-8"),
      target.localBytes,
    );
  });

  it("admits only the named path and still blocks on the other", () => {
    const target = conflictedTarget();

    const rows = previewRows(
      target.projectPath,
      "--force-path",
      FIRST_CONFLICT_PATH,
    );
    assert.equal(authorityFor(rows, FIRST_CONFLICT_PATH), "granted-path");
    assert.equal(authorityFor(rows, SECOND_CONFLICT_PATH), "withheld");

    const partial = runCliInstaller(
      target.projectPath,
      "--agent",
      "codex",
      "--force-path",
      FIRST_CONFLICT_PATH,
    );
    assert.notEqual(
      partial.status,
      0,
      "one named path cannot admit a second conflict",
    );
    assert.equal(
      readFileSync(join(target.projectPath, SECOND_CONFLICT_PATH), "utf-8"),
      target.localBytes,
    );
  });

  // Bare --force is an alias that sets the same authority, so one flag covers both.
  // See src/cli/install-command.ts (search: "function readManagedSetupAuthority").
  it("replaces every managed conflict under --force-managed", () => {
    const target = conflictedTarget();

    const rows = previewRows(target.projectPath, "--force-managed");
    assert.equal(authorityFor(rows, FIRST_CONFLICT_PATH), "granted-managed");
    assert.equal(authorityFor(rows, SECOND_CONFLICT_PATH), "granted-managed");

    const forced = runCliInstaller(
      target.projectPath,
      "--agent",
      "codex",
      "--force-managed",
    );
    assert.equal(forced.status, 0, forced.stderr || forced.stdout);
    assert.notEqual(
      readFileSync(join(target.projectPath, FIRST_CONFLICT_PATH), "utf-8"),
      target.localBytes,
    );
    // Managed authority reaches system-owned conflicts only; user content is a separate decision.
    assert.equal(
      readFileSync(join(target.projectPath, USER_OWNED_PATH), "utf-8"),
      target.userOwnedBytes,
    );
  });

  it("never replaces user-owned content under managed authority alone", () => {
    const target = conflictedTarget();

    const rows = previewRows(
      target.projectPath,
      "--force-managed",
      "--force-path",
      USER_OWNED_PATH,
    );
    // Naming a user-owned path without the user-owned flag authorizes nothing for it.
    assert.equal(authorityFor(rows, USER_OWNED_PATH), "not-required");
  });

  it("replaces one named user-owned file when both authorities name it", () => {
    const target = conflictedTarget();

    const rows = previewRows(
      target.projectPath,
      "--force-managed",
      "--force-user-owned",
      "--force-path",
      USER_OWNED_PATH,
    );
    assert.equal(authorityFor(rows, USER_OWNED_PATH), "granted-user-owned");

    const replaced = runCliInstaller(
      target.projectPath,
      "--agent",
      "codex",
      "--force-managed",
      "--force-user-owned",
      "--force-path",
      USER_OWNED_PATH,
    );
    assert.equal(replaced.status, 0, replaced.stderr || replaced.stdout);
    assert.notEqual(
      readFileSync(join(target.projectPath, USER_OWNED_PATH), "utf-8"),
      target.userOwnedBytes,
      "the named user-owned file must be re-seeded from its template",
    );
    // The user's config was never named, so it keeps every byte.
    assert.match(
      readFileSync(
        join(target.projectPath, ".goat-flow", "config.yaml"),
        "utf-8",
      ),
      /post-turn-safety/u,
    );
  });

  it("rejects force replacement for a user-owned file with no package source", () => {
    const target = conflictedTarget();
    const configPath = join(target.projectPath, NON_REPLACEABLE_USER_PATH);
    const configBefore = readFileSync(configPath, "utf-8");

    const refused = runCliInstaller(
      target.projectPath,
      "--agent",
      "codex",
      "--force-managed",
      "--force-user-owned",
      "--force-path",
      NON_REPLACEABLE_USER_PATH,
    );

    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /not replaceable from a package source/u);
    assert.equal(readFileSync(configPath, "utf-8"), configBefore);
  });

  it("rejects a named path absent from the preview", () => {
    const target = conflictedTarget();

    const mistyped = runCliInstaller(
      target.projectPath,
      "--agent",
      "codex",
      "--force-path",
      ".goat-flow/logs/quality/READM.md",
    );

    assert.notEqual(mistyped.status, 0);
    assert.match(mistyped.stderr, /names no path in this preview/u);
    assert.equal(
      readFileSync(join(target.projectPath, FIRST_CONFLICT_PATH), "utf-8"),
      target.localBytes,
      "a rejected authority must leave every conflict untouched",
    );
  });

  it("warns and continues when a retried named path no longer needs authority", () => {
    const target = conflictedTarget();
    const command = [
      "--agent",
      "codex",
      "--force-path",
      FIRST_CONFLICT_PATH,
      "--force-path",
      SECOND_CONFLICT_PATH,
    ];
    const first = runCliInstaller(target.projectPath, ...command);
    assert.equal(first.status, 0, first.stderr);

    // The same command again names two paths that the first run already resolved.
    const retry = runCliInstaller(target.projectPath, ...command);

    assert.equal(retry.status, 0, retry.stderr);
    assert.match(retry.stderr, /needs no authority/u);
    assert.match(retry.stdout, /Install verified for codex/u);
  });

  it("rejects a broad user-owned override with no named path", () => {
    const target = conflictedTarget();

    const broad = runCliInstaller(
      target.projectPath,
      "--agent",
      "codex",
      "--force-user-owned",
    );

    assert.equal(broad.status, 2, broad.stderr);
    assert.match(broad.stderr, /requires at least one --force-path/u);
  });
});
