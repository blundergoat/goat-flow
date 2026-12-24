/**
 * Keeps the retired Bash policy checks out of preflight's direct stages.
 *
 * The separately published verification command keeps its own fixture contract.
 * Complete source and a consumer install pass, and a missing policy entrypoint stops before any self-test runs.
 *
 * Audit checks of installed hooks keep the default Node runtime and report parse and self-test failures.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, it, test } from "node:test";

const repositoryRoot = resolve(import.meta.dirname, "../..");
const fixtureDirectories: string[] = [];
const policies = ["deny-dangerous", "deny-git-mutations"];
const installedDirectory = ".goat-flow/hooks";

afterEach(() => {
  for (const directory of fixtureDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

// Writes fixture files and their parent directories inside the temporary project.
function writeFixture(directory: string, path: string, content: string) {
  const destination = join(directory, path);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, content);
}

// Harmless hooks expose scheduling without rerunning the real policy corpus for each drift case.
function createFixture() {
  const directory = mkdtempSync(join(tmpdir(), "goat-preflight-policy-"));
  fixtureDirectories.push(directory);
  writeFixture(
    directory,
    "workflow/manifest.json",
    JSON.stringify({
      agents: {
        codex: { hooks_dir: installedDirectory },
        claude: { hooks_dir: installedDirectory },
      },
    }),
  );
  for (const root of ["workflow/hooks", installedDirectory]) {
    for (const policy of policies) {
      writeFixture(
        directory,
        `${root}/${policy}.mjs`,
        `import { appendFileSync } from "node:fs";
import { relative, sep } from "node:path";
appendFileSync("policy-runs", relative(process.cwd(), process.argv[1]).split(sep).join("/") + " " + process.argv[2] + "\\n");
`,
      );
    }
    for (const path of [
      "policy-evaluation.mjs",
      "policy-corpus.mjs",
      "gh-graphql-read.cjs",
      "vendor/graphql.cjs",
    ]) {
      writeFixture(directory, `${root}/${path}`, "fixture runtime bytes\n");
    }
  }
  writeFixture(directory, "workflow/hooks/deny-dangerous/corpus.json", "full");
  writeFixture(
    directory,
    "workflow/hooks/deny-dangerous/corpus.smoke.json",
    "smoke",
  );
  writeFixture(
    directory,
    installedDirectory + "/deny-dangerous/corpus.json",
    "smoke",
  );
  return directory;
}

describe("preflight policy retirement", () => {
  it("does not schedule or invoke the retired Bash policy checks", () => {
    const source = readFileSync(
      join(repositoryRoot, "scripts/preflight-checks.sh"),
      "utf8",
    );
    assert.doesNotMatch(source, /deny-dangerous\.sh|deny-git-mutations\.sh/u);
    assert.doesNotMatch(source, /--self-test=full|run_configured_hook_smokes/u);
    assert.doesNotMatch(source, /section "Deny Policy"/u);
  });

  // Spawns both documented commands. An installed project runs its two smoke suites; a goat-flow checkout also runs both full suites.
  // The checkout command must also refuse incomplete or outdated copies before any suite runs.
  it("requires complete canonical runtime in the documented verification command", () => {
    // Reads the first Bash block after a phrase, so a renamed heading fails with the file to open.
    const documentedCommand = (path: string, phrase: string): string => {
      const guide = readFileSync(join(repositoryRoot, path), "utf8");
      const block = guide
        .slice(guide.indexOf(phrase))
        .match(/```bash\n([\s\S]*?)\n\s*```/u)?.[1];
      assert.ok(guide.includes(phrase) && block, `${path}: ${phrase}`);
      return block;
    };
    const command = documentedCommand(
      "docs/coding-standards/testing.md",
      "**Compare source and installed files, then run every suite.**",
    );
    const installedCommand = documentedCommand(
      "workflow/skills/playbooks/hook-policy-testing.md",
      "## Availability Check",
    );

    for (const [state, removedPath, documented] of [
      ["complete", null, command],
      ["consumer", "workflow/hooks", installedCommand],
    ] as const) {
      const directory = createFixture();
      // The consumer fixture has no canonical hook source, like a project that only installed goat-flow.
      if (removedPath)
        rmSync(join(directory, removedPath), { recursive: true });
      const result = spawnSync("bash", ["-c", documented], {
        cwd: directory,
        encoding: "utf8",
        timeout: 10_000,
      });
      assert.equal(
        result.status,
        0,
        `${state}: ${result.stdout}${result.stderr}`,
      );
      assert.deepEqual(
        readFileSync(join(directory, "policy-runs"), "utf8")
          .trim()
          .split("\n")
          .sort(),
        policies
          .flatMap((policy) => [
            `${installedDirectory}/${policy}.mjs --self-test=smoke`,
            ...(state === "complete"
              ? [`workflow/hooks/${policy}.mjs --self-test=full`]
              : []),
          ])
          .sort(),
        `fixture ${state}`,
      );
    }
    // Canonical source without its policy entrypoint must stop before any self-test runs.
    const incomplete = createFixture();
    rmSync(join(incomplete, "workflow/hooks/deny-dangerous.mjs"));
    const refused = spawnSync("bash", ["-c", command], {
      cwd: incomplete,
      encoding: "utf8",
      timeout: 10_000,
    });
    assert.equal(refused.status, 2, `${refused.stdout}${refused.stderr}`);
    assert.match(refused.stderr, /workflow\/hooks\/deny-dangerous\.mjs/u);
    assert.equal(existsSync(join(incomplete, "policy-runs")), false);
    const stale = createFixture();
    writeFixture(
      stale,
      installedDirectory + "/deny-dangerous/corpus.json",
      "full",
    );
    const drift = spawnSync("bash", ["-c", command], {
      cwd: stale,
      encoding: "utf8",
      timeout: 10_000,
    });
    assert.equal(drift.status, 1, drift.stdout + drift.stderr);
    assert.equal(existsSync(join(stale, "policy-runs")), false);
  });
});

import { verifyDirectHookRuntime } from "../../src/cli/audit/check-agent-deny-runtime.js";
import {
  checkHookFileSyntax,
  checkHookSelfTest,
} from "../../src/cli/audit/check-agent-deny-mechanism.js";
import {
  makeCtx,
  PROFILES,
  stubAgentFacts,
  stubFS,
} from "../unit/audit-command/helpers.js";

// Writes and runs an installed Node control so extracting native invocation cannot silently change the default audit route.
test("installed direct audit keeps the default Node transport", () => {
  const parent = realpathSync(
    mkdtempSync(join(tmpdir(), "goat-audit-default-")),
  );
  const project = join(parent, "goat's installed & (default) [fixture]");
  try {
    const script = ".goat-flow/hooks/deny-dangerous.mjs";
    mkdirSync(join(project, ".goat-flow/hooks"), { recursive: true });
    writeFileSync(
      join(project, script),
      'process.stderr.write("BLOCKED: Policy destructive: installed fixture\\n"); process.exitCode = 2;\n',
    );
    const facts = stubAgentFacts({ agent: PROFILES.claude });
    const result = verifyDirectHookRuntime(
      makeCtx({ projectPath: project }),
      facts,
      script,
    );
    assert.equal(result.ok, true, JSON.stringify(result));
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

// Writes failing installed controls so audit reports Node parse and self-test failures using the installed default runtime.
test("mechanism checks retain installed Node parsing and self-test defaults", () => {
  const parent = realpathSync(
    mkdtempSync(join(tmpdir(), "goat-audit-installed-mechanism-")),
  );
  try {
    const hooks = join(parent, ".goat-flow/hooks");
    mkdirSync(join(hooks, "deny-dangerous"), { recursive: true });
    writeFileSync(join(hooks, "invalid.mjs"), "const = ;\n");
    writeFileSync(join(hooks, "deny-dangerous.mjs"), "process.exitCode = 7;\n");
    writeFileSync(
      join(hooks, "deny-git-mutations.mjs"),
      "process.exitCode = 0;\n",
    );
    const ctx = makeCtx({
      projectPath: parent,
      agents: [stubAgentFacts({ agent: PROFILES.claude })],
      fs: stubFS({
        readFile: (path) => {
          try {
            return readFileSync(join(parent, path), "utf8");
          } catch {
            return null;
          }
        },
      }),
    });
    assert.equal(
      checkHookFileSyntax(ctx, ".goat-flow/hooks", "invalid.mjs").status,
      "syntax-error",
    );
    const result = checkHookSelfTest(ctx);
    assert.ok(result);
    assert.match(result.message, /self-test.*failed for claude/u);
    assert.match(result.howToFix ?? "", /Run node .*\.mjs/u);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
