/**
 * Instruction audits must suggest replacements for obsolete policy self-test probes without rewriting a consumer's guidance.
 *
 * A project whose instructions, scripts or CI still call a retired hook file is warned with the replacement, and its files stay unchanged.
 * Run it after adding or retiring a hook entrypoint that instructions might still call.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  runContentQualityChecks,
  scanContentQuality,
} from "../../src/cli/audit/check-content-quality.js";
import { findRetiredPathReferences } from "../../src/cli/retired-paths.js";
import { makeCtx, stubFS } from "../fixtures/projects/index.js";

const RULE = "retired-hook-self-test";

test("instruction audit warns about both retired policy self-tests, including fenced commands", () => {
  const text = [
    "# Checks",
    "```bash",
    "bash .goat-flow/hooks/deny-dangerous.sh --self-test=smoke",
    "bash './.goat-flow/hooks/deny-git-mutations.sh' --self-test=full",
    "```",
    "Run `.goat-flow/hooks/deny-dangerous.sh --self-test`.",
  ].join("\n");
  for (const path of [
    "AGENTS.md",
    "CLAUDE.md",
    ".github/copilot-instructions.md",
  ]) {
    const findings = scanContentQuality(path, text).filter(
      (row) => row.rule === RULE,
    );
    assert.deepEqual(
      findings.map((row) => [row.path, row.line, row.severity]),
      [
        [path, 3, "warning"],
        [path, 4, "warning"],
        [path, 6, "warning"],
      ],
    );
    assert.deepEqual(
      findings.map((row) => row.suggestion),
      [
        "Run `node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke` instead.",
        "Run `node ./.goat-flow/hooks/deny-git-mutations.mjs --self-test=smoke` locally. For full coverage, run `node workflow/hooks/deny-git-mutations.mjs --self-test=full` in a framework checkout.",
        "Run `node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke` locally. For full coverage, run `node workflow/hooks/deny-dangerous.mjs --self-test=full` in a framework checkout.",
      ],
    );
  }
});

test("framework full checks keep their mode and retired consumer scripts get the same advice as instructions", () => {
  const framework = "bash workflow/hooks/deny-dangerous.sh --self-test=full";
  assert.equal(
    scanContentQuality("AGENTS.md", framework).find((row) => row.rule === RULE)
      ?.suggestion,
    "Run `node workflow/hooks/deny-dangerous.mjs --self-test=full` instead.",
  );
  for (const mode of ["--self-test", "--self-test=full"]) {
    const script = "bash .goat-flow/hooks/deny-git-mutations.sh " + mode;
    const advice = scanContentQuality("AGENTS.md", script).find(
      (row) => row.rule === RULE,
    )?.suggestion;
    assert.match(
      advice ?? "",
      /--self-test=smoke.*workflow\/hooks.*--self-test=full/u,
      mode,
    );
    assert.equal(
      findRetiredPathReferences(script, false, stubFS({}))[0]?.note,
      advice,
      mode,
    );
  }
});

test("warns about installed Node full checks in scripts and instructions without flagging smoke or framework runs", () => {
  const text = [
    "node .goat-flow/hooks/deny-dangerous.mjs --self-test",
    'node "./.goat-flow/hooks/deny-git-mutations.mjs" --self-test=full',
    'node .goat-flow/hooks/deny-dangerous.mjs --root "my project" --self-test=full',
    "node .goat-flow/hooks/deny-git-mutations.mjs --root=. --self-test",
    "node .goat-flow/hooks/deny-dangerous.mjs --root . --self-test=smoke",
    "node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke",
    "node workflow/hooks/deny-dangerous.mjs --self-test=full",
    "node .goat-flow/hooks/post-turn-safety.mjs --self-test",
    "node .goat-flow/hooks/deny-dangerous.mjs --self-test=other",
    "node other/.goat-flow/hooks/deny-dangerous.mjs --self-test",
    "node .goat-flow/hooks/deny-dangerous.mjs --check 'git status'",
  ].join("\n");
  const scripts = findRetiredPathReferences(text, false, stubFS({}));
  assert.deepEqual(
    scripts.map((row) => row.line),
    [1, 2, 3, 4],
  );
  assert.match(
    scripts[0]?.note ?? "",
    /deny-dangerous\.mjs --self-test=smoke/u,
  );
  assert.match(
    scripts[1]?.note ?? "",
    /deny-git-mutations\.mjs --self-test=smoke/u,
  );
  const instructions = scanContentQuality("AGENTS.md", text).filter(
    (row) => row.rule === RULE,
  );
  assert.deepEqual(
    instructions.map((row) => row.line),
    [1, 2, 3, 4],
  );
  assert.match(instructions[0]?.message ?? "", /smoke/u);
});

test("instruction audit keeps native probes, unrelated scripts and historical incident evidence quiet", () => {
  const native = "node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke";
  const old = "bash .goat-flow/hooks/deny-dangerous.sh --self-test";
  for (const [path, text] of [
    ["AGENTS.md", native],
    ["AGENTS.md", "bash scripts/check.sh --self-test"],
    ["AGENTS.md", "bash .goat-flow/hooks/deny-dangerous.sh --check 'rm -rf /'"],
    ["AGENTS.md", "bash other/.goat-flow/hooks/deny-dangerous.sh --self-test"],
    [".goat-flow/learning-loop/lessons/hook-testing.md", old],
    ["docs/migration.md", old],
  ] as const) {
    assert.deepEqual(
      scanContentQuality(path, text).filter((row) => row.rule === RULE),
      [],
    );
  }
  assert.deepEqual(
    scanContentQuality("AGENTS.md", old, "restricted").filter(
      (row) => row.rule === RULE,
    ),
    [],
  );
});

test("read-only content audit includes nested instructions and leaves the supplied guidance unchanged", () => {
  const paths = [
    "src/AGENTS.override.md",
    ".github/instructions/checks.instructions.md",
  ];
  const text =
    'bash ".goat-flow\\hooks\\deny-git-mutations.sh" --self-test=smoke\r\n';
  const files = new Map(paths.map((path) => [path, text]));
  const before = [...files.entries()];
  const report = runContentQualityChecks(
    makeCtx({
      fs: stubFS({
        exists: (path) => files.has(path),
        readFile: (path) => files.get(path) ?? null,
        glob: () => paths,
      }),
    }),
  );
  const findings = report.findings.filter((row) => row.rule === RULE);
  assert.deepEqual(
    findings.map((row) => row.path),
    [...paths].sort(),
  );
  assert.ok(
    findings.every(
      (row) =>
        row.line === 1 &&
        row.suggestion ===
          "Run `node .goat-flow/hooks/deny-git-mutations.mjs --self-test=smoke` instead.",
    ),
  );
  assert.deepEqual([...files.entries()], before);
});

test("instruction audit covers all four retired hook entrypoints", () => {
  const text = [
    "bash .goat-flow/hooks/post-turn-safety.sh --self-test",
    "bash .goat-flow/hooks/gruff-code-quality.sh --self-test",
  ].join("\n");
  const findings = scanContentQuality("CLAUDE.md", text).filter(
    (row) => row.rule === RULE,
  );
  assert.deepEqual(
    findings.map((row) => [row.line, row.suggestion]),
    [
      [
        1,
        "Run `node .goat-flow/hooks/post-turn-safety.mjs --self-test` instead.",
      ],
      [
        2,
        "Run `node .goat-flow/hooks/gruff-code-quality.mjs --self-test` instead.",
      ],
    ],
  );
});

// Builds an in-memory project whose script, CI workflow and package.json call removed hook files; a lesson and a Node fixture string stay quiet.
// Each reported call must carry its path, line and suggested replacement.
test("content audit reports each retired-path call in scripts, CI workflows and package.json", () => {
  const files = new Map([
    [
      "scripts/preflight.sh",
      [
        "#!/usr/bin/env bash",
        "if [ -f .goat-flow/hooks/deny-dangerous.sh ]; then",
        "  bash .goat-flow/hooks/deny-dangerous.sh --self-test",
        "fi",
        "shellcheck .goat-flow/hooks/*/*.sh",
        "shellcheck .goat-flow/hooks/local-*.sh",
        "shellcheck .goat-flow/hooks/*.sh",
      ].join("\n"),
    ],
    ["scripts/clean.sh", "rm -rf dist\n"],
    [
      "scripts/profile.mjs",
      'writeFileSync(path, ".goat-flow/hooks/deny-dangerous.sh");\n',
    ],
    [
      ".github/workflows/ci.yml",
      "      - run: bash .goat-flow/hooks/deny-dangerous/deny-dangerous-self-test.sh\n",
    ],
    [
      "package.json",
      JSON.stringify(
        {
          scripts: {
            hooks: "bash ./.goat-flow/hooks/deny-git-mutations.sh --check",
            full: 'node .goat-flow/hooks/deny-dangerous.mjs --root "my project" --self-test=full',
            smoke:
              'node .goat-flow/hooks/deny-dangerous.mjs --root "my project" --self-test=smoke',
          },
        },
        null,
        2,
      ),
    ],
    [
      ".goat-flow/learning-loop/lessons/hooks.md",
      "The old `.goat-flow/hooks/deny-dangerous.sh` runtime was retired.\n",
    ],
  ]);
  const directories = new Map([
    ["scripts", ["preflight.sh", "clean.sh", "profile.mjs"]],
    [".github/workflows", ["ci.yml"]],
    [".goat-flow/learning-loop/lessons/", ["hooks.md"]],
  ]);
  const ctx = makeCtx({
    fs: stubFS({
      exists: (path) => files.has(path) || directories.has(path),
      isReadableDirectory: (path) => directories.has(path),
      listDir: (path) => directories.get(path) ?? [],
      readFile: (path) => files.get(path) ?? null,
      // A project Bash hook matches `*.sh`, so that glob stays quiet; `*/*.sh` has no match outside the retired hooks and is reported.
      glob: (pattern) =>
        pattern === ".goat-flow/hooks/*.sh"
          ? [".goat-flow/hooks/local-lint.sh"]
          : [],
    }),
  });

  const findings = runContentQualityChecks(ctx).findings.filter(
    (finding) => finding.rule === "retired-path-reference",
  );

  assert.deepEqual(
    findings.map((finding) => [finding.path, finding.line, finding.suggestion]),
    [
      [
        ".github/workflows/ci.yml",
        1,
        "Run `node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke` and `node .goat-flow/hooks/deny-git-mutations.mjs --self-test=smoke` locally. For full coverage, run `node workflow/hooks/deny-dangerous.mjs --self-test=full` and `node workflow/hooks/deny-git-mutations.mjs --self-test=full` in a framework checkout.",
      ],
      [
        "package.json",
        3,
        "Use `node .goat-flow/hooks/deny-git-mutations.mjs --check` instead.",
      ],
      [
        "package.json",
        4,
        "Run `node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke` locally. For full coverage, run `node workflow/hooks/deny-dangerous.mjs --self-test=full` in a framework checkout.",
      ],
      [
        "scripts/preflight.sh",
        2,
        "Use `node .goat-flow/hooks/deny-dangerous.mjs` instead.",
      ],
      [
        "scripts/preflight.sh",
        3,
        "Run `node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke` locally. For full coverage, run `node workflow/hooks/deny-dangerous.mjs --self-test=full` in a framework checkout.",
      ],
      [
        "scripts/preflight.sh",
        5,
        "This glob targets retired Bash hooks. To check the Node hooks, use `.goat-flow/hooks/**/*.mjs`.",
      ],
    ],
  );
});

// Install keeps an old guide that the project marked as its own, so advising the project to stop calling it would lose its rules.
test("audit leaves a script alone when it reads a retired guide the project owns", () => {
  const guide = ".goat-flow/skill-docs/playbooks/writing-style.md";
  /**
   * Audits a project whose lint script reads the retired guide.
   *
   * @param guideText - full text of the project's copy of that guide
   * @returns the advice given for retired paths, empty when the script is left alone
   */
  const suggestionsFor = (guideText: string) => {
    const files = new Map([
      ["scripts/lint.sh", `cat ${guide}\n`],
      [guide, guideText],
    ]);
    const ctx = makeCtx({
      fs: stubFS({
        exists: (path) => files.has(path) || path === "scripts",
        isReadableDirectory: (path) => path === "scripts",
        listDir: (path) => (path === "scripts" ? ["lint.sh"] : []),
        readFile: (path) => files.get(path) ?? null,
      }),
    });
    return runContentQualityChecks(ctx)
      .findings.filter((finding) => finding.rule === "retired-path-reference")
      .map((finding) => finding.suggestion);
  };

  assert.deepEqual(
    suggestionsFor("---\ngoat-flow-ownership: user-owned\n---\n# Ours\n"),
    [],
  );
  assert.deepEqual(suggestionsFor("# Old packaged guide\n"), [
    "Use `.goat-flow/skill-docs/playbooks/writing-human-facing-prose.md` instead.",
  ]);
});

// A target repository's own scripts are scanned during install and audit, so one line of repeated wildcards must not stall either command.
test("checks a hook glob with a long run of wildcards promptly and still matches retired hooks", () => {
  const noLocalMatches = { glob: () => [] as string[], readFile: () => null };
  const startedAt = performance.now();
  const references = findRetiredPathReferences(
    "shellcheck .goat-flow/hooks/*************x.sh",
    false,
    noLocalMatches,
  );
  const elapsedMilliseconds = performance.now() - startedAt;

  assert.deepEqual(references, []);
  // 13 uncollapsed wildcards take several seconds and the collapsed pattern well under a millisecond, so 1000 ms separates the two.
  assert.ok(
    elapsedMilliseconds < 1000,
    `wildcard scan took ${Math.round(elapsedMilliseconds)} ms`,
  );

  // Collapsing keeps the glob's meaning: three adjacent wildcards still cover the retired Bash hooks.
  const retiredOnly = {
    glob: () => [".goat-flow/hooks/deny-dangerous.sh"],
    readFile: () => null,
  };
  assert.deepEqual(
    findRetiredPathReferences(
      "shellcheck .goat-flow/hooks/***.sh",
      false,
      retiredOnly,
    ).map((reference) => reference.token),
    [".goat-flow/hooks/***.sh"],
  );
});
