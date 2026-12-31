/**
 * Protect the lint verdict a maintainer sees when running preflight, and the list of folders it covers.
 *
 * A real missing ESLint configuration reproduces startup failure before any lint diagnostic rows exist.
 * The production verdict block must fail that run while preserving clean, warning-only, and ordinary error outcomes.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";

const repositoryRoot = resolve(import.meta.dirname, "../..");

const preflightSource = readFileSync(
  resolve(repositoryRoot, "scripts/preflight-checks.sh"),
  "utf8",
);

/** Reads the one line in preflight that lists what it lints, so these tests use the real list. */
function productionLintTargets(): { line: string; targets: string[] } {
  const lines = [...preflightSource.matchAll(/^ *(lint_targets=\((.*)\))$/gmu)];
  assert.equal(lines.length, 1, "preflight must set lint_targets once");
  const [[, line, targets]] = lines;
  return { line, targets: targets.split(" ") };
}

/** Spawns the real classifier or ESLint with finite input, then reads and removes private capture files. */
function runWithFileStreams(
  command: string,
  args: string[],
  input = "",
  env: NodeJS.ProcessEnv = process.env,
) {
  const directory = mkdtempSync(join(tmpdir(), "goat-eslint-verdict-streams-"));
  const inputPath = join(directory, "stdin");
  const stdoutPath = join(directory, "stdout");
  const stderrPath = join(directory, "stderr");
  const descriptors: number[] = [];
  try {
    writeFileSync(inputPath, input, { flag: "wx", mode: 0o600 });
    descriptors.push(openSync(inputPath, "r"));
    for (const path of [stdoutPath, stderrPath])
      descriptors.push(openSync(path, "wx", 0o600));
    const result = spawnSync(command, args, {
      cwd: repositoryRoot,
      encoding: "utf8",
      env,
      stdio: descriptors,
    });
    return {
      ...result,
      stdout: readFileSync(stdoutPath, "utf8"),
      stderr: readFileSync(stderrPath, "utf8"),
    };
  } finally {
    for (const descriptor of descriptors) closeSync(descriptor);
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Check the production preflight verdict; this helper spawns Bash using a captured ESLint result.
 * Use to prove a developer sees a failed preflight when ESLint cannot start, without running unrelated repository gates.
 *
 * @param exitCode - actual ESLint process status; zero includes warning-only runs
 * @param output - captured stdout and stderr; empty output must not turn a non-zero exit into success
 * @returns the Bash process result, whose status and stdout expose preflight's actual verdict
 */
function runPreflightLintClassifier(exitCode: number, output: string) {
  const classifierStart = preflightSource.indexOf(
    "        # Count only diagnostic rows",
  );
  const classifierEnd = preflightSource.indexOf(
    '    else\n        skip "ESLint (not configured)"',
    classifierStart,
  );
  assert.ok(
    classifierStart >= 0 && classifierEnd > classifierStart,
    "production ESLint classifier must be located",
  );
  return runWithFileStreams(
    "bash",
    [
      "-c",
      `
lint_output=$(cat)
lint_exit=$1
${productionLintTargets().line}
warnings=0
failures=0
pass(){ printf 'PASS %s\n' "$*"; }
warn(){ printf 'WARN %s\n' "$*"; }
fail(){ failures=$((failures + 1)); printf 'FAIL %s\n' "$*"; }
details_pipe(){ cat; }
${preflightSource.slice(classifierStart, classifierEnd)}
exit "$failures"
`,
      "preflight-eslint-fixture",
      String(exitCode),
    ],
    output,
  );
}

describe("preflight ESLint verdict", () => {
  it("fails on a real missing-config error even without lint diagnostic rows", () => {
    const lint = runWithFileStreams(process.execPath, [
      "node_modules/eslint/bin/eslint.js",
      "--config",
      "test/fixtures/absent-preflight-eslint-config.mjs",
      "src/cli",
    ]);
    assert.equal(lint.status, 2, lint.stdout + lint.stderr);
    assert.match(lint.stdout + lint.stderr, /ENOENT/u);
    const result = runPreflightLintClassifier(
      lint.status,
      lint.stdout + lint.stderr,
    );
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /FAIL ESLint execution failed \(exit 2\)/u);
    assert.match(result.stdout, /ENOENT/u);
    assert.doesNotMatch(result.stdout, /PASS ESLint/u);
  });

  it("lints the saved-check modules and names them in the rerun command", () => {
    const { targets } = productionLintTargets();
    assert.deepEqual(targets, [
      "src/cli",
      "src/dashboard",
      "src/hooks",
      "evals",
    ]);
    const options =
      /npx eslint (.*)"\$\{lint_targets\[@\]\}"/u.exec(preflightSource)?.[1] ??
      "";
    // A target only counts if the ESLint configuration does not ignore the files under it.
    // Colour codes would hide the rows preflight counts, so its options must keep them out even when colour is forced.
    const lint = runWithFileStreams(
      process.execPath,
      [
        "node_modules/eslint/bin/eslint.js",
        ...options.split(" ").filter(Boolean),
        "--stdin",
        "--stdin-filename",
        "evals/lib/unsaved-example.mjs",
      ],
      "const unused = 1;\n",
      { ...process.env, FORCE_COLOR: "1" },
    );
    assert.equal(lint.status, 1, lint.stdout + lint.stderr);
    const result = runPreflightLintClassifier(lint.status, lint.stdout);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.ok(
      result.stdout.includes(
        "FAIL ESLint (1 errors, 0 warnings) - run npx eslint src/cli src/dashboard src/hooks evals",
      ),
      result.stdout,
    );
  });

  it("preserves successful, warning-only, and ordinary error verdicts", () => {
    // The fatal-startup fix must preserve existing clean, warning-only, and ordinary error outcomes.
    for (const [exit, output, status, message] of [
      [0, "", 0, "PASS ESLint"],
      [0, "  1:1  warning  Forbidden non-null assertion\n", 0, "WARN ESLint"],
      [1, "  1:1  error  Unexpected floating promise\n", 1, "FAIL ESLint"],
    ] as const) {
      const result = runPreflightLintClassifier(exit, output);
      assert.equal(result.status, status, result.stdout + result.stderr);
      assert.ok(result.stdout.includes(message), result.stdout);
    }
  });
});
