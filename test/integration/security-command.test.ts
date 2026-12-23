/**
 * Run the real `goat-flow security` commands to check what a reviewer can do before and after approval.
 *
 * Exercise the exit codes people and CI jobs use to distinguish invalid requests from failed scans.
 * A shell stand-in handles scanner requests so the tests never start an installed Semgrep.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import {
  installFakeSemgrep,
  makePrivateFolder,
  makeScanTarget,
  sandboxSkipReason,
  semgrepDocument,
  semgrepFinding,
} from "../helpers/security-fake-scanner.js";

const REPOSITORY_ROOT = resolve(import.meta.dirname, "..", "..");
const CLI = join(REPOSITORY_ROOT, "src", "cli", "cli.ts");
const BUILT_CLI = join(REPOSITORY_ROOT, "dist", "cli", "cli.js");
const SPAWN_GUARD = pathToFileURL(
  join(REPOSITORY_ROOT, "test", "helpers", "spawn-guard.mjs"),
).href;
const sandboxSkip = sandboxSkipReason();
// The messages for a missing scanner and for a version outside the supported range name this installed guide section.
const OPTIONAL_TOOLS_GUIDE =
  /Optional tools in \.goat-flow\/skill-docs\/playbooks\/README\.md \(added by goat-flow install\)/u;
const linuxSkip = process.platform === "linux" ? false : "needs Linux";
const folders: string[] = [];
const temporary = makePrivateFolder("runtime");
const cache = join(temporary, "cache");
const runtime = join(cache, "goat-flow", "security");
folders.push(temporary);

/** Register a disposable folder so the suite removes it even when its case fails. */
function disposable(folder: string): string {
  folders.push(folder);
  return folder;
}

/**
 * Give the CLI a private cache so its lock and leftover copies are independent of other test suites.
 * Side effects: starts one Node process; only `run` starts a sandboxed scan, and only `report` writes a file into the target.
 */
function security(
  args: string[],
  searchPath: string,
  options: {
    input?: string;
    env?: Record<string, string>;
    entry?: string[];
  } = {},
) {
  return spawnSync(
    process.execPath,
    [...(options.entry ?? ["--import", "tsx", CLI]), "security", ...args],
    {
      cwd: REPOSITORY_ROOT,
      encoding: "utf8",
      // A command without piped input gets an empty stream so it cannot wait for a reviewer to type.
      input: options.input ?? "",
      timeout: 60_000,
      env: {
        HOME: process.env.HOME,
        PATH: searchPath,
        TMPDIR: temporary,
        XDG_CACHE_HOME: cache,
        ...options.env,
      },
    },
  );
}

/** Require a runnable preview. Only the later run command passes its digest as authorization. */
function runnablePreviewDigest(
  target: string,
  searchPath: string,
  env?: Record<string, string>,
): string {
  const result = security(
    ["preview", target, "--scanner", "semgrep", "--scope", "src"],
    searchPath,
    { env },
  );
  assert.equal(result.status, 0, result.stderr);
  const preview = JSON.parse(result.stdout);
  assert.equal(
    preview.decision.execution,
    "runnable",
    JSON.stringify(preview.decision),
  );
  return preview.previewDigest;
}

/** Build the `run` arguments for one approved digest. */
function runArguments(target: string, digest: string): string[] {
  return [
    "run",
    target,
    "--scanner",
    "semgrep",
    "--scope",
    "src",
    "--authorize",
    digest,
  ];
}

after(() => {
  // Discard the stand-in tools and reports created by this suite so later runs start with their own evidence.
  for (const folder of folders)
    rmSync(folder, { recursive: true, force: true });
});

describe("security command usage", () => {
  // Each row is a request the CLI must refuse before it reads the target or starts anything.
  const refused: Array<[string, string[], RegExp]> = [
    ["a missing output path", ["report", ".", "--output"], /output/u],
    ["a missing short output path", ["report", ".", "-o"], /-o/u],
    ["an unknown option", ["tools", ".", "--bogus"], /bogus/u],
    ["no action", [], /security requires/u],
    ["an unknown action", ["scan"], /security requires/u],
    [
      "a free-form command",
      ["run", ".", "semgrep --config auto"],
      /one project/u,
    ],
    [
      "preview without a scope",
      ["preview", ".", "--scanner", "semgrep"],
      /--scope/u,
    ],
    [
      "preview without a scanner",
      ["preview", ".", "--scope", "src"],
      /--scanner/u,
    ],
    [
      "an unknown scanner",
      ["preview", ".", "--scanner", "other", "--scope", "src"],
      /semgrep/u,
    ],
    [
      "run without approval",
      ["run", ".", "--scanner", "semgrep", "--scope", "src"],
      /--authorize/u,
    ],
    [
      "a malformed approval",
      [
        "run",
        ".",
        "--scanner",
        "semgrep",
        "--scope",
        "src",
        "--authorize",
        "yes",
      ],
      /--authorize/u,
    ],
    [
      "import without a file",
      ["import", ".", "--scanner", "semgrep"],
      /--input/u,
    ],
    [
      "report without a destination",
      ["report", ".", "--input", "-"],
      /--output/u,
    ],
    [
      "an output file for a scan",
      ["tools", ".", "--output", "a.json"],
      /--output/u,
    ],
    ["a text format", ["tools", ".", "--format", "text"], /JSON/u],
    [
      "a scanner for a comparison",
      ["compare", ".", "--scanner", "semgrep"],
      /--scanner/u,
    ],
    [
      "a history scan for a comparison",
      ["compare", ".", "--history"],
      /--history/u,
    ],
  ];
  // Each invalid request must tell the reviewer what to change and give scripts the same usage exit code.
  for (const [label, args, message] of refused) {
    it(`refuses ${label} with exit 2`, () => {
      const result = security(args, "");
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, message);
      assert.equal(result.stdout, "");
    });
  }

  it("keeps security flags away from other commands", () => {
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", CLI, "status", ".", "--authorize", "a".repeat(64)],
      { cwd: REPOSITORY_ROOT, encoding: "utf8", timeout: 60_000 },
    );
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--authorize is only valid for the security/u);
  });
});

describe("security tools and preview", { skip: linuxSkip }, () => {
  it("describes an absent scanner with exit 0", () => {
    const target = disposable(makeScanTarget());
    const result = security(["tools", target], "");
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.scanners[0].name, "semgrep");
    assert.equal(report.scanners[0].state, "unavailable");
  });

  /** Read the Semgrep entry that `security tools` reports for one PATH. */
  function semgrepTool(searchPath: string) {
    const target = disposable(makeScanTarget());
    const result = security(["tools", target], searchPath);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).scanners[0];
  }

  it("says what an absent Semgrep skips and where the optional tools guide is", () => {
    const semgrep = semgrepTool("");
    const problems = semgrep.problems.join(" ");
    assert.match(problems, /No semgrep program was found on PATH\./u);
    assert.match(problems, /Semgrep is optional/u);
    assert.match(problems, /import a report or read the code/u);
    assert.match(problems, OPTIONAL_TOOLS_GUIDE);
  });

  it("adds nothing for a supported Semgrep", () => {
    const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")));
    const semgrep = semgrepTool(tool.binDirectory);
    assert.equal(semgrep.state, "available");
    assert.deepEqual(semgrep.problems, []);
  });

  it("shows an incompatible Semgrep version beside the supported range", () => {
    const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")), {
      version: "2.0.0",
    });
    const semgrep = semgrepTool(tool.binDirectory);
    assert.equal(semgrep.state, "unsupported");
    const problems = semgrep.problems.join(" ");
    assert.ok(
      problems.includes(
        `Semgrep 2.0.0 is outside the supported range ${semgrep.supportedVersions}.`,
      ),
      problems,
    );
    assert.match(problems, /install a release in that range yourself/u);
    assert.match(problems, OPTIONAL_TOOLS_GUIDE);
    assert.doesNotMatch(problems, /upgrade/iu);
  });

  // This fixture writes a second version folder into the stand-in installation, so discovery finds two recorded versions and trusts neither.
  it("says Semgrep compatibility is unknown without advising a change", () => {
    const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")));
    mkdirSync(
      join(
        tool.installation,
        "lib",
        "python3.12",
        "site-packages",
        "semgrep-1.190.0.dist-info",
      ),
    );
    const semgrep = semgrepTool(tool.binDirectory);
    assert.equal(semgrep.state, "unsupported");
    const problems = semgrep.problems.join(" ");
    assert.match(problems, /cannot tell whether it is compatible/u);
    assert.doesNotMatch(problems, /upgrade|install a release/iu);
  });

  it("names no approved preview when a run finds no scanner", () => {
    const target = disposable(makeScanTarget());
    const result = security(runArguments(target, "0".repeat(64)), "");
    assert.equal(result.status, 1, result.stderr + result.stdout);
    const scan = JSON.parse(result.stdout);
    assert.equal(scan.state, "unavailable");
    assert.equal(scan.run.provenance, "UNVERIFIED");
    assert.equal(scan.run.previewDigest, null);
  });

  it("withholds an unsafe cache without creating it or its lock", () => {
    const target = disposable(makeScanTarget());
    const parent = disposable(makePrivateFolder("cache"));
    chmodSync(parent, 0o1777);
    // Reject both a cache inside the project and a shared writable parent before creating private scan files.
    for (const [cacheHome, reason] of [
      [target, /outside/u],
      [parent, /writable/u],
    ] as const) {
      const result = security(
        ["preview", target, "--scanner", "semgrep", "--scope", "src"],
        "",
        {
          env: { XDG_CACHE_HOME: cacheHome },
        },
      );
      assert.equal(result.status, 0, result.stderr);
      const preview = JSON.parse(result.stdout);
      assert.match(preview.decision.unmet.join(" "), reason);
      assert.equal(existsSync(join(cacheHome, "goat-flow")), false);
    }
  });

  it("reports missing flock in both tools and preview", () => {
    const target = disposable(makeScanTarget());
    // Only this CLI process sees a missing system program. Never change the host's installation to exercise a refusal.
    const preload = `
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      const resolve = fs.realpathSync;
      fs.realpathSync = Object.assign((path, ...args) => {
        if (path === "/usr/bin/flock") throw new Error("missing");
        return resolve(path, ...args);
      }, resolve);
      syncBuiltinESMExports();
    `;
    const env = {
      NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(preload)}`,
    };
    const tools = security(["tools", target], "", { env });
    assert.equal(tools.status, 0, tools.stderr);
    assert.match(JSON.parse(tools.stdout).sandbox.problems.join(" "), /flock/u);
    const preview = security(
      ["preview", target, "--scanner", "semgrep", "--scope", "src"],
      "",
      { env },
    );
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(JSON.parse(preview.stdout).decision.unmet.join(" "), /flock/u);
  });

  it("starts no process while it describes, previews and compares scans", () => {
    // The TypeScript loader can start its own compiler service, so only the built CLI can show that no process starts.
    assert.ok(
      existsSync(BUILT_CLI),
      "dist/cli/cli.js is missing; run `npm run build` first",
    );
    const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")));
    const target = disposable(makeScanTarget());
    const journal = join(disposable(makePrivateFolder("journal")), "spawns");
    const env = {
      GOAT_TEST_SPAWN_LOG: journal,
      GOAT_TEST_SPAWN_PRELOAD: SPAWN_GUARD,
      GOAT_TEST_SPAWN_ALLOWED: "[]",
      NODE_OPTIONS: `--import=${SPAWN_GUARD}`,
    };
    // Listing tools, previewing and comparing reports must all work without starting a scanner.
    for (const args of [
      ["tools", target],
      ["preview", target, "--scanner", "semgrep", "--scope", "src"],
      ["compare", target],
    ]) {
      const result = security(args, tool.binDirectory, {
        env,
        entry: [BUILT_CLI],
      });
      assert.equal(result.status, 0, result.stderr);
      // A preview writes nothing, so the private folder it names must not exist yet.
      assert.equal(existsSync(cache), false);
      // Only preview tells the reviewer where a future approved run will copy files.
      if (args[0] === "preview")
        assert.equal(JSON.parse(result.stdout).storage.privateCopy, runtime);
    }
    const started = readFileSync(journal, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .filter((event) => event.event !== "loaded");
    assert.deepEqual(started, []);
  });
});

describe("security run", { skip: sandboxSkip }, () => {
  it("ignores an unusable legacy folder in the system temporary directory", () => {
    const env = { TMPDIR: disposable(makePrivateFolder("legacy")) };
    const legacy = join(env.TMPDIR, `goat-flow-security-${process.getuid?.()}`);
    mkdirSync(legacy);
    chmodSync(legacy, 0o777);
    const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")));
    const target = disposable(makeScanTarget());
    const digest = runnablePreviewDigest(target, tool.binDirectory, env);
    const result = security(runArguments(target, digest), tool.binDirectory, {
      env,
    });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.deepEqual(readdirSync(legacy), []);
  });

  it("returns a lead from an approved scan and removes its copy", () => {
    const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")));
    const target = disposable(makeScanTarget());
    const digest = runnablePreviewDigest(target, tool.binDirectory);
    const result = security(runArguments(target, digest), tool.binDirectory);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const scan = JSON.parse(result.stdout);
    assert.equal(scan.state, "complete");
    assert.equal(scan.origin, "executed");
    assert.equal(scan.evidenceUse, "lead-only");
    assert.equal(scan.run.previewDigest, digest);
    assert.equal(scan.run.provenance, "AUTHORIZED-PREVIEW");
    assert.equal(scan.leads[0].status, "unresolved");
    assert.equal(scan.leads[0].path, "src/run.ts");
    assert.doesNotMatch(result.stdout + result.stderr, /CANARY/u);
    assert.deepEqual(readdirSync(runtime), ["scan.lock"]);
    assert.equal(existsSync(join(target, ".goat-flow")), false);
  });

  it("never prints scanner text when a scan fails", () => {
    const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")), {
      script: "echo CANARY-STDOUT; printf '\\033[31mCANARY-STDERR' >&2; exit 2",
    });
    const target = disposable(makeScanTarget());
    const digest = runnablePreviewDigest(target, tool.binDirectory);
    const result = security(runArguments(target, digest), tool.binDirectory);
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).state, "failed");
    assert.doesNotMatch(result.stdout + result.stderr, /CANARY/u);
  });

  // Writes one stand-in scanner and one target, then rewrites a source file and the scanner itself;
  // each step changes a single input, so every refusal has one cause.
  it("refuses an approval after the source, scope or program changed", () => {
    const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")));
    const target = disposable(makeScanTarget());
    // A refused run must name no approved preview, so a saved report cannot claim that approval.
    const assertRefused = (args: string[], change: string): void => {
      const result = security(args, tool.binDirectory);
      assert.equal(result.status, 2, `${change}: ${result.stdout}`);
      const scan = JSON.parse(result.stdout);
      assert.equal(scan.state, "withheld", change);
      assert.equal(scan.run.provenance, "UNVERIFIED", change);
      assert.equal(scan.run.previewDigest, null, change);
    };
    const digest = runnablePreviewDigest(target, tool.binDirectory);
    const widened = runArguments(target, digest);
    widened[widened.indexOf("src")] = ".";
    assertRefused(widened, "wider scope");
    writeFileSync(join(target, "src", "run.ts"), "export {};\n");
    assertRefused(runArguments(target, digest), "changed source");
    const fresh = runnablePreviewDigest(target, tool.binDirectory);
    writeFileSync(tool.entryPath, "echo swapped\n");
    assertRefused(runArguments(target, fresh), "replaced program");
  });

  it("refuses a program changed after approval and runs verified bytes after copying", () => {
    const target = disposable(makeScanTarget());
    // Changing a program before copying must stop the scan. A later edit must leave the verified private copy in use.
    for (const timing of ["before", "after"]) {
      const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")));
      const digest = runnablePreviewDigest(target, tool.binDirectory);
      // Replace the disposable entry at the copy boundary. Only the private copy may run.
      const preload = `
        import fs from "node:fs";
        import { syncBuiltinESMExports } from "node:module";
        const copy = fs.copyFileSync;
        fs.copyFileSync = (path, ...args) => {
          if (path !== ${JSON.stringify(tool.entryPath)}) return copy(path, ...args);
          const replace = () => fs.writeFileSync(path, "exit 72\\n");
          if (${timing === "before"}) replace();
          copy(path, ...args);
          if (${timing === "after"}) replace();
        };
        syncBuiltinESMExports();
      `;
      const result = security(runArguments(target, digest), tool.binDirectory, {
        env: {
          NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(preload)}`,
        },
      });
      const scan = JSON.parse(result.stdout);
      assert.equal(readFileSync(tool.entryPath, "utf8"), "exit 72\n");
      assert.equal(
        scan.state,
        timing === "before" ? "withheld" : "complete",
        result.stdout,
      );
      assert.equal(scan.run.previewDigest, timing === "before" ? null : digest);
      assert.deepEqual(readdirSync(runtime), ["scan.lock"]);
    }
  });

  it("stops the scan and cleans up if process monitoring fails", () => {
    const target = disposable(makeScanTarget());
    const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")), {
      script: "sleep 5",
    });
    const digest = runnablePreviewDigest(target, tool.binDirectory);
    const preload = `
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      const list = fs.readdirSync;
      fs.readdirSync = (path, ...args) => {
        if (path === "/proc") throw new Error("unavailable process list");
        return list(path, ...args);
      };
      syncBuiltinESMExports();
    `;
    const result = security(runArguments(target, digest), tool.binDirectory, {
      env: {
        NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(preload)}`,
      },
    });
    assert.equal(result.status, 1, result.stderr);
    const scan = JSON.parse(result.stdout);
    assert.equal(scan.state, "failed");
    assert.match(scan.reasons.join(" "), /resource use/u);
    assert.deepEqual(readdirSync(runtime), ["scan.lock"]);
  });

  it("isolates concurrent caches and cleans up after a process group interrupt", async () => {
    const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")), {
      script: "sleep 43",
    });
    const target = disposable(makeScanTarget());
    const digest = runnablePreviewDigest(target, tool.binDirectory);
    const child = spawn(
      process.execPath,
      ["--import", "tsx", CLI, "security", ...runArguments(target, digest)],
      {
        cwd: REPOSITORY_ROOT,
        detached: true,
        env: {
          HOME: process.env.HOME,
          PATH: tool.binDirectory,
          TMPDIR: temporary,
          XDG_CACHE_HOME: cache,
        },
      },
    );
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    const closed = new Promise<number | null>((done) =>
      child.on("close", done),
    );
    try {
      // The copy exists only while the first scan holds the lock. A second command must see contention only in that cache.
      for (let attempt = 0; attempt < 200; attempt += 1) {
        // The private copy signals that the first scan holds its lock and a second request can test contention.
        if (
          existsSync(runtime) &&
          readdirSync(runtime).some((name) => name.startsWith("scan-"))
        )
          break;
        await new Promise((done) => setTimeout(done, 50));
      }
      const busy = security(runArguments(target, digest), tool.binDirectory);
      assert.equal(busy.status, 2, busy.stderr);
      assert.match(busy.stdout, /Another security scan is already running/u);
      const other = installFakeSemgrep(
        disposable(makePrivateFolder("second-tool")),
      );
      const env = {
        XDG_CACHE_HOME: disposable(makePrivateFolder("second-cache")),
      };
      const secondDigest = runnablePreviewDigest(
        target,
        other.binDirectory,
        env,
      );
      const run = security(
        runArguments(target, secondDigest),
        other.binDirectory,
        { env },
      );
      assert.equal(run.status, 0, run.stderr + run.stdout);
    } finally {
      // If the scan is still running, interrupt its process group as a user would with Ctrl+C.
      if (child.pid && child.exitCode === null)
        process.kill(-child.pid, "SIGINT");
      assert.equal(await closed, 1);
    }
    assert.equal(JSON.parse(output).state, "cancelled");
    assert.deepEqual(readdirSync(runtime), ["scan.lock"]);
  });
});

describe("security import and report", { skip: linuxSkip }, () => {
  it("waits for delayed writes on nonblocking stdin", async () => {
    const target = disposable(makeScanTarget());
    // Initializing Node's stdin stream makes the pipe nonblocking before the CLI reads it.
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "--import",
        "data:text/javascript,process.stdin.pause()",
        CLI,
        "security",
        "import",
        target,
        "--scanner",
        "semgrep",
        "--input",
        "-",
      ],
      { cwd: REPOSITORY_ROOT, timeout: 15_000 },
    );
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    const done = new Promise((resolve) => child.once("close", resolve));
    // A short first write followed by a pause exposes readers that treat EAGAIN as EOF or an error.
    const input = JSON.stringify(semgrepDocument(["src/run.ts"]));
    child.stdin.write(input.slice(0, 1));
    const timer = setTimeout(() => child.stdin.end(input.slice(1)), 1000);
    try {
      assert.equal(await done, 0);
      assert.equal(JSON.parse(output).state, "complete");
    } finally {
      clearTimeout(timer);
    }
  });

  it("imports from standard input and saves one new reviewed report", () => {
    const target = disposable(makeScanTarget());
    const imported = security(
      ["import", target, "--scanner", "semgrep", "--input", "-"],
      "",
      {
        input: JSON.stringify(
          semgrepDocument(["src/run.ts"], [semgrepFinding("src/run.ts")]),
        ),
      },
    );
    assert.equal(imported.status, 0, imported.stderr);
    assert.equal(JSON.parse(imported.stdout).origin, "imported");
    assert.doesNotMatch(imported.stdout, /CANARY/u);

    const folder = join(target, ".goat-flow", "logs", "security");
    const output = join(folder, "2026-12-15-semgrep.md");
    const args = ["report", target, "--input", "-", "--output", output];
    const edited = JSON.parse(imported.stdout);
    edited.run.version = "unsupported prose";
    const refused = security(args, "", { input: JSON.stringify(edited) });
    assert.equal(refused.status, 2);
    assert.equal(existsSync(output), false);
    const saved = security(args, "", { input: imported.stdout });
    assert.equal(saved.status, 0, saved.stderr);
    assert.match(readFileSync(output, "utf8"), /## Unresolved leads/u);

    const again = security(args, "", { input: imported.stdout });
    assert.equal(again.status, 2);
    assert.match(again.stderr, /already exists/u);
  });

  it("saves reports only as Markdown in the security log folder", () => {
    const target = disposable(makeScanTarget());
    mkdirSync(join(target, "docs"));
    // A report must stay in the security log folder, use Markdown and leave the folder's README alone.
    for (const output of [
      join(target, "docs", "report.md"),
      join(target, ".goat-flow", "logs", "security", "README.md"),
      join(target, ".goat-flow", "logs", "security", "report.json"),
      join(target, ".goat-flow", "logs", "security", "..", "escape.md"),
      join(disposable(makePrivateFolder("outside")), "report.md"),
    ]) {
      const result = security(
        ["report", target, "--input", "-", "--output", output],
        "",
        { input: "{}" },
      );
      assert.equal(result.status, 2, output);
      assert.match(result.stderr, /\.goat-flow\/logs\/security/u);
      assert.equal(existsSync(output), false);
    }
  });

  // The test writes an imported scan and a separate assessment. Comparing saved reports must leave both files intact.
  it("compares saved reports without changing the project", () => {
    const target = disposable(makeScanTarget());
    const imported = security(
      ["import", target, "--scanner", "semgrep", "--input", "-"],
      "",
      {
        input: JSON.stringify(
          semgrepDocument(["src/run.ts"], [semgrepFinding("src/run.ts")]),
        ),
      },
    );
    const folder = join(target, ".goat-flow", "logs", "security");
    const saved = security(
      ["report", target, "--input", "-", "--output", join(folder, "one.md")],
      "",
      { input: imported.stdout },
    );
    assert.equal(saved.status, 0, saved.stderr);
    writeFileSync(join(folder, "assessment.md"), "# CANARY-ASSESSMENT\n");
    const before = readdirSync(folder);

    const compared = security(["compare", target], "");
    assert.equal(compared.status, 0, compared.stderr);
    const result = JSON.parse(compared.stdout);
    assert.equal(result.schemaVersion, "goat-flow.security-comparison.v1");
    assert.deepEqual(
      result.leads.map((lead: { path: string; presence: string }) => [
        lead.path,
        lead.presence,
      ]),
      // The import records a sighting, but its missing scan time prevents a comparison with later scans.
      [["src/run.ts", "not-compared"]],
    );
    assert.deepEqual(
      result.skipped.map((entry: { file: string }) => entry.file),
      ["assessment.md"],
    );
    assert.doesNotMatch(compared.stdout, /CANARY/u);
    assert.deepEqual(readdirSync(folder), before);
  });

  // The CI guide tells a job what each exit code means, so its documented command must behave that way.
  // Side effects: each round writes semgrep.json again in the disposable project.
  it("keeps findings apart from a broken check in the documented CI command", () => {
    const guide = readFileSync(
      join(REPOSITORY_ROOT, "docs", "cli.md"),
      "utf8",
    ).split("**In CI.**")[1];
    // If the CI section disappears, fail with the missing command message before starting a child process.
    const documented = /```bash\ngoat-flow security (.+) > \S+\n```/u.exec(
      guide ?? "",
    )?.[1];
    assert.ok(documented, "docs/cli.md has no CI command");
    const target = disposable(makeScanTarget());
    /** Run the documented arguments against this project instead of the current folder. */
    const runDocumented = () =>
      security(
        documented.split(" ").map((word) => (word === "." ? target : word)),
        "",
      );

    assert.equal(runDocumented().status, 2, "no report to read");
    const cases: Array<[string, number, number]> = [
      [
        JSON.stringify(
          semgrepDocument(["src/run.ts"], [semgrepFinding("src/run.ts")]),
        ),
        0,
        1,
      ],
      [JSON.stringify(semgrepDocument(["src/run.ts"])), 0, 0],
      [JSON.stringify(semgrepDocument([])), 1, 0],
      ["{", 1, 0],
    ];
    // Give the documented command each report in turn so CI can distinguish a lead from a broken import.
    for (const [content, status, leads] of cases) {
      writeFileSync(join(target, "semgrep.json"), content);
      const result = runDocumented();
      assert.equal(result.status, status, result.stderr || content);
      assert.equal(JSON.parse(result.stdout).leads.length, leads, content);
    }
  });

  it("marks an incomplete import with exit 1", () => {
    const target = disposable(makeScanTarget());
    const result = security(
      ["import", target, "--scanner", "semgrep", "--input", "-"],
      "",
      { input: JSON.stringify(semgrepDocument([])) },
    );
    assert.equal(result.status, 1, result.stderr);
    assert.equal(JSON.parse(result.stdout).state, "partial");
  });
});
