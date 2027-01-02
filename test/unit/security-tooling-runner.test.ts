/**
 * Check when a reviewer may start a local scanner and what the running process can access.
 *
 * Use the discovery and preview cases on Linux to check the approval decision before launch.
 * Sandbox cases start real processes and name the missing host control when they must skip.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import {
  acquireScanLock,
  openScanWorkspace,
  requireExecutableFile,
  sandboxCommand,
} from "../../src/cli/security/containment.js";
import { SCAN_LIMITS } from "../../src/cli/security/contract.js";
import { buildScanPreview } from "../../src/cli/security/scan-preview.js";
import {
  copyScanSelection,
  selectScanFiles,
} from "../../src/cli/security/scan-snapshot.js";
import { superviseScan } from "../../src/cli/security/scan-supervisor.js";
import { discoverSemgrep } from "../../src/cli/security/tool-discovery.js";
import {
  installFakeSemgrep,
  makePrivateFolder,
  makeScanTarget,
  missingSandboxTools,
  sandboxSkipReason,
} from "../helpers/security-fake-scanner.js";

const folders: string[] = [];
const sandboxSkip = sandboxSkipReason();
const linuxSkip = process.platform === "linux" ? false : "needs Linux";
const userId = process.getuid?.();

/** Register a disposable folder so the suite removes it even when its case fails. */
function disposable(folder: string): string {
  folders.push(folder);
  return folder;
}

/** Discover a stand-in from one PATH value exactly as the CLI would on Linux. */
function discover(targetRoot: string, searchPath: string) {
  return discoverSemgrep({ targetRoot, searchPath, platform: "linux", userId });
}

/** Preview the stand-in against a target with every other input fixed. */
function preview(target: string, searchPath: string, scopes = ["src"]) {
  return buildScanPreview({
    projectPath: target,
    scopes,
    searchPath,
    platform: process.platform,
    userId,
  });
}

/**
 * Find the test's sleep processes by their marker, even after a worker detaches from its parent.
 * Error behavior: skip unreadable command lines because the test cannot identify those processes.
 */
function workerPids(marker: string): string[] {
  return readdirSync("/proc").filter((id) => {
    // Only numeric entries in /proc represent process IDs.
    if (!/^\d+$/u.test(id)) return false;
    try {
      const argv = readFileSync(`/proc/${id}/cmdline`, "utf8").split("\0");
      return argv[0] === "sleep" && argv[1] === marker;
    } catch {
      // A worker can exit between listing its process and reading its arguments. It then contributes no match.
      return false;
    }
  });
}

/** Poll for worker startup or cleanup. Exhausting the retries returns normally so the caller can assert the observed process count. */
async function pollForWorkers(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 40 && !condition(); attempt += 1) {
    await delay(50);
  }
}

/**
 * Run shell commands in the product's real sandbox with only the named limits tightened.
 * Side effects: writes a stand-in scanner, a target and its private copy, all removed by the suite, then starts one sandboxed shell.
 */
async function runSandboxed(
  script: string,
  overrides: Partial<Record<keyof typeof SCAN_LIMITS, number>> = {},
  signal?: AbortSignal,
) {
  const limits = { ...SCAN_LIMITS, ...overrides };
  const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")), {
    script,
  });
  const target = disposable(makeScanTarget());
  const workspace = disposable(makePrivateFolder("workspace"));
  const rulesPath = join(workspace, "rules.yml");
  const copyRoot = join(workspace, "src");
  writeFileSync(rulesPath, "rules: []\n");
  copyScanSelection(target, selectScanFiles(target, ["src"]), copyRoot);
  const found = discover(target, tool.binDirectory);
  assert.ok(found.program, found.problems.join("; "));
  const command = sandboxCommand({
    programDigests: preview(target, tool.binDirectory).preview.scanner
      .programDigests,
    program: found.program,
    copyRoot,
    rulesPath,
    scannerArguments: ["scan"],
    limits,
  });
  return superviseScan(command, limits, signal);
}

after(() => {
  // Discard temporary tools and private scan folders before another suite checks discovery.
  for (const folder of folders)
    rmSync(folder, { recursive: true, force: true });
});

describe("trusted scanner discovery", { skip: linuxSkip }, () => {
  // Check both installation layouts so a reviewer can see the installed version without starting the scanner.
  for (const installer of ["uv", "pipx"] as const) {
    it(`reads a ${installer} installation's version from its folders`, () => {
      const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")), {
        installer,
      });
      const found = discover(disposable(makeScanTarget()), tool.binDirectory);
      assert.equal(found.state, "available", found.problems.join("; "));
      assert.equal(found.version, "1.189.0");
      assert.equal(found.path, tool.entryPath);
    });
  }

  it("reports an absent scanner without treating it as an error", () => {
    const found = discover(
      disposable(makeScanTarget()),
      disposable(makePrivateFolder("empty")),
    );
    assert.equal(found.state, "unavailable");
    assert.equal(found.program, null);
  });

  it("refuses a scanner the target supplies, even through an outside link", () => {
    const target = disposable(makeScanTarget());
    const tool = installFakeSemgrep(join(target, "vendor-tool"));
    const outside = disposable(makePrivateFolder("outside"));
    symlinkSync(tool.entryPath, join(outside, "semgrep"));
    // An outside link still points to the project's own scanner, so neither search path supplies a trusted tool.
    for (const searchPath of [tool.binDirectory, outside]) {
      const found = discover(target, searchPath);
      assert.equal(found.state, "untrusted");
      assert.equal(found.program, null);
      assert.match(found.problems.join(" "), /inside the target/u);
    }
  });

  it("ignores relative PATH entries, which the target would control", () => {
    const found = discover(disposable(makeScanTarget()), "bin::./bin");
    assert.equal(found.state, "unavailable");
  });

  it("refuses programs and folders that another user could replace", () => {
    const target = disposable(makeScanTarget());
    const openFolder = installFakeSemgrep(disposable(makePrivateFolder("a")));
    chmodSync(join(openFolder.installation, "bin"), 0o777);
    const openCore = installFakeSemgrep(disposable(makePrivateFolder("b")));
    chmodSync(openCore.corePath, 0o775);
    // A writable installation folder or scanner binary lets someone else change the program after review.
    for (const tool of [openFolder, openCore]) {
      const found = discover(target, tool.binDirectory);
      assert.equal(found.state, "untrusted");
      assert.match(found.problems.join(" "), /group or other users/u);
    }
  });

  it("marks versions and installation types outside the contract as unsupported", () => {
    const target = disposable(makeScanTarget());
    const cases = [
      { version: "1.127.9" },
      { version: "2.0.0" },
      { installer: "none" as const },
    ];
    // An unsupported version or installation layout must explain why the tool is unavailable for a run.
    for (const options of cases) {
      const tool = installFakeSemgrep(
        disposable(makePrivateFolder("unsupported")),
        options,
      );
      const found = discover(target, tool.binDirectory);
      assert.equal(found.state, "unsupported", JSON.stringify(options));
      assert.equal(found.program, null);
    }
  });

  // Move the fixture interpreter out of /usr so discovery needs the virtual environment's home setting.
  it("requires an ordinary, bounded config file for managed Python", () => {
    const target = disposable(makeScanTarget());
    const root = disposable(makePrivateFolder("python"));
    const tool = installFakeSemgrep(root);
    const home = join(root, ".pyenv", "versions", "3.12", "bin");
    mkdirSync(home, { recursive: true });
    const interpreter = join(home, "python3");
    writeFileSync(interpreter, "stand-in\n", { mode: 0o755 });
    const link = join(tool.installation, "bin", "python");
    rmSync(link);
    symlinkSync(interpreter, link);

    const config = join(tool.installation, "pyvenv.cfg");
    const settings = `home = ${home}\n`;
    writeFileSync(config, settings);
    assert.equal(discover(target, tool.binDirectory).state, "available");
    writeFileSync(config, settings + " ".repeat(64 * 1024));
    assert.equal(discover(target, tool.binDirectory).state, "unsupported");
    const outside = join(root, "other.cfg");
    writeFileSync(outside, settings);
    rmSync(config);
    symlinkSync(outside, config);
    assert.equal(discover(target, tool.binDirectory).state, "unsupported");
  });

  it("never mounts a Python folder that could expose the home folder", () => {
    const root = disposable(makePrivateFolder("home"));
    const tool = installFakeSemgrep(root);
    const interpreter = join(root, "bin", "python3");
    writeFileSync(interpreter, "stand-in\n", { mode: 0o755 });
    rmSync(join(tool.installation, "bin", "python"));
    symlinkSync(interpreter, join(tool.installation, "bin", "python"));
    const found = discover(disposable(makeScanTarget()), tool.binDirectory);
    assert.equal(found.state, "unsupported");
    assert.match(found.problems.join(" "), /Python/u);
  });
});

describe("source selection", { skip: linuxSkip }, () => {
  // The fixture writes one file of each excluded kind and links to a second folder, so a missing count identifies the rule that broke.
  it("counts every excluded file by reason and never follows links", () => {
    const target = disposable(makeScanTarget());
    const outside = disposable(makePrivateFolder("outside"));
    writeFileSync(join(outside, "secret.ts"), "export const canary = 1;\n");
    symlinkSync(join(outside, "secret.ts"), join(target, "src", "linked.ts"));
    symlinkSync(outside, join(target, "src", "linked-folder"));
    mkdirSync(join(target, "src", "node_modules", "dep"), { recursive: true });
    writeFileSync(join(target, "src", "node_modules", "dep", "a.ts"), "1;\n");
    writeFileSync(join(target, "src", "notes.txt"), "notes\n");
    writeFileSync(join(target, "src", ".semgrepignore"), "*.ts\n");
    writeFileSync(
      join(target, "src", "large.ts"),
      "x".repeat(SCAN_LIMITS.fileBytes + 1),
    );
    const selection = selectScanFiles(target, ["src"]);
    assert.deepEqual(
      selection.files.map((file) => file.path),
      ["src/run.ts"],
    );
    assert.deepEqual(selection.excluded, {
      "dependency-folder": 1,
      link: 2,
      "too-large": 1,
      "unsupported-type": 2,
    });
    const overlap = selectScanFiles(target, [
      "src",
      "src/notes.txt",
      "src/large.ts",
    ]);
    assert.deepEqual(overlap.excluded, selection.excluded);
  });

  it("refuses scopes that leave the target or pass through a link", () => {
    const target = disposable(makeScanTarget());
    const outside = disposable(makePrivateFolder("outside"));
    mkdirSync(join(outside, "child"));
    symlinkSync(outside, join(target, "linked"));
    // Reject empty, missing, linked and out-of-project paths before offering a scan for approval.
    for (const scope of [
      "",
      "..",
      "/etc",
      "linked",
      "linked/child",
      "missing",
    ]) {
      assert.throws(() => selectScanFiles(target, [scope]), /scope/iu, scope);
    }
  });

  // The fixture writes valid TypeScript in both excluded folders and folders named after inherited JavaScript properties.
  it("applies the same folder rules to explicit paths and directory walks", () => {
    const target = disposable(makePrivateFolder("scopes"));
    // Give ordinary folder names and excluded locations real files so the preview must distinguish them.
    for (const name of [
      "constructor",
      "toString",
      "node_modules/dep",
      ".git",
      ".semgrepignore",
    ]) {
      mkdirSync(join(target, name), { recursive: true });
      writeFileSync(join(target, name, "index.ts"), "export {};\n");
    }
    // For each scanner, choosing a folder or naming its contents explicitly must yield the same coverage.
    for (const profile of ["semgrep", "gitleaks"] as const) {
      const selected = selectScanFiles(target, ["."], SCAN_LIMITS, profile);
      const direct = selectScanFiles(
        target,
        [
          "constructor",
          "toString",
          "node_modules/dep/index.ts",
          ".git",
          ".semgrepignore",
        ],
        SCAN_LIMITS,
        profile,
      );
      assert.deepEqual(direct.files, selected.files);
      assert.deepEqual(direct.excluded, selected.excluded);
      const overlap = selectScanFiles(
        target,
        [".", "node_modules/dep/index.ts"],
        SCAN_LIMITS,
        profile,
      );
      assert.deepEqual(overlap.excluded, selected.excluded);
      assert.ok(
        selected.files.some((file) => file.path === "constructor/index.ts"),
      );
      assert.ok(
        selected.files.some((file) => file.path === "toString/index.ts"),
      );
      assert.equal(selected.excluded["dependency-folder"], 1);
      assert.equal(selected.excluded["version-control"], 1);
    }
  });

  it("limits directory entries across folders even when every file is excluded", () => {
    const target = disposable(makePrivateFolder("entries"));
    mkdirSync(join(target, "docs"));
    writeFileSync(join(target, "docs", "first.md"), "one");
    writeFileSync(join(target, "second.md"), "two");
    const scopes = [".", "docs"];
    const limits = { ...SCAN_LIMITS, directoryEntries: 3 };
    const selection = selectScanFiles(target, scopes, limits);
    assert.equal(selection.excluded["unsupported-type"], 2);
    assert.throws(
      () => selectScanFiles(target, scopes, { ...limits, directoryEntries: 2 }),
      /2 directory entries.*narrower --scope/u,
    );
  });

  it("stops for a narrower scope instead of dropping files quietly", () => {
    const target = disposable(makeScanTarget());
    writeFileSync(join(target, "src", "second.ts"), "export {};\n");
    assert.throws(
      () => selectScanFiles(target, ["src"], { ...SCAN_LIMITS, files: 1 }),
      /narrower --scope/u,
    );
  });

  it("refuses to copy a file that changed after it was selected", () => {
    const target = disposable(makeScanTarget());
    const selection = selectScanFiles(target, ["src"]);
    writeFileSync(join(target, "src", "run.ts"), "export const swapped = 1;\n");
    const destination = join(disposable(makePrivateFolder("copy")), "src");
    assert.throws(
      () => copyScanSelection(target, selection, destination),
      /changed/u,
    );
  });

  it("copies only selected files beside one empty ignore file", () => {
    const target = disposable(makeScanTarget());
    writeFileSync(join(target, ".semgrepignore"), "src/\n");
    writeFileSync(join(target, ".semgrep.yml"), "rules: []\n");
    const destination = join(disposable(makePrivateFolder("copy")), "src");
    copyScanSelection(target, selectScanFiles(target, ["."]), destination);
    assert.deepEqual(readdirSync(destination).sort(), [
      ".semgrepignore",
      "src",
    ]);
    assert.equal(readFileSync(join(destination, ".semgrepignore"), "utf8"), "");
  });
});

describe("preview", { skip: linuxSkip }, () => {
  it("keeps one digest for unchanged inputs and a new one for every bound change", () => {
    const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")));
    const target = disposable(makeScanTarget());
    /** Preview again and keep only the digest a person would approve. */
    const digest = (scopes?: string[]) =>
      preview(target, tool.binDirectory, scopes).preview.previewDigest;
    const digests = [digest()];
    assert.equal(digest(), digests[0]);
    assert.equal(digest(["src", "./src", "src"]), digests[0]);
    digests.push(digest(["."]));
    writeFileSync(join(target, "src", "run.ts"), "export {};\n");
    digests.push(digest());
    writeFileSync(join(target, "src", "notes.txt"), "excluded\n");
    digests.push(digest());
    writeFileSync(tool.entryPath, "exit 0\n");
    digests.push(digest());
    writeFileSync(tool.corePath, "swapped core\n");
    digests.push(digest());
    // Scope, source, exclusions, entry program and core program must each have produced their own digest.
    assert.equal(new Set(digests).size, 6);
  });

  it("names the digest, limits, rules and effects a person must approve", () => {
    const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")));
    const target = disposable(makeScanTarget());
    const { preview: shown } = preview(target, tool.binDirectory);
    assert.match(shown.previewDigest, /^[a-f0-9]{64}$/u);
    assert.equal(shown.target.root, target);
    assert.equal(shown.target.revision, "unresolved");
    assert.equal(shown.target.dirtyState, "not-determined");
    assert.deepEqual(shown.limits, SCAN_LIMITS);
    assert.equal(shown.rules.license, "MIT");
    assert.equal(shown.rules.ruleIds.length, 3);
    assert.equal(shown.effects.connectivity, "offline-only");
    assert.equal(shown.effects.targetControlledExecution, false);
    assert.equal(shown.storage.reportDestination, "none");
    assert.equal(shown.coverage.gitignoreConsulted, false);
  });

  it("withholds execution on platforms without the required sandbox", () => {
    const target = disposable(makeScanTarget());
    // On macOS and Windows the preview must explain why local execution is unavailable and withhold the run plan.
    for (const platform of ["darwin", "win32"] as const) {
      const { preview: shown, plan } = buildScanPreview({
        projectPath: target,
        scopes: ["src"],
        searchPath: "",
        platform,
        userId,
      });
      assert.equal(shown.decision.execution, "execution-withheld");
      assert.equal(plan, null);
      assert.match(shown.decision.unmet.join(" "), /Linux/u);
    }
  });
});

describe("scan workspace and lock", { skip: linuxSkip }, () => {
  const missingFlock = missingSandboxTools.includes("/usr/bin/flock");
  it("refuses a second scan while one holds the lock, then frees it", (t) => {
    // Without the host lock utility, this test cannot show that a second scan is refused while the first holds the lock.
    if (missingFlock) return t.skip("needs /usr/bin/flock");
    const target = disposable(makeScanTarget());
    const folder = disposable(makePrivateFolder("runtime"));
    const first = acquireScanLock(target, folder);
    assert.ok(first);
    try {
      assert.equal(acquireScanLock(target, folder), null);
    } finally {
      first.release();
    }
    const second = acquireScanLock(target, folder);
    assert.ok(second);
    second.release();
  });

  it("releases the lock when its owner dies without cleanup", async (t) => {
    // Testing recovery after a crash requires a real lock that the operating system can release.
    if (missingFlock) return t.skip("needs /usr/bin/flock");
    const target = disposable(makeScanTarget());
    const folder = disposable(makePrivateFolder("crash"));
    const owner = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        `
      import { acquireScanLock } from "./src/cli/security/containment.ts";
      const lock = acquireScanLock(process.argv[1], process.argv[2]);
      if (!lock) process.exit(1);
      process.stdout.write("held");
      setInterval(() => {}, 10000);
    `,
        target,
        folder,
      ],
      { timeout: 15000 },
    );
    const closed = once(owner, "close");
    try {
      const ready = await Promise.race([once(owner.stdout, "data"), closed]);
      assert.equal(String(ready[0]), "held");
      assert.equal(acquireScanLock(target, folder), null);
    } finally {
      owner.kill("SIGKILL");
      await closed;
    }
    const next = acquireScanLock(target, folder);
    assert.ok(next);
    next.release();
  });

  it("reports a lock file error instead of calling it another scan", () => {
    const target = disposable(makeScanTarget());
    const folder = disposable(makePrivateFolder("lock"));
    mkdirSync(join(folder, "scan.lock"));
    assert.throws(() => acquireScanLock(target, folder), /scan\.lock/u);
  });

  it("keeps its copy outside the target and reports one left by a crash", (t) => {
    // Only a locked workspace can show which private copy a crashed scan left behind.
    if (missingFlock) return t.skip("needs /usr/bin/flock");
    const base = disposable(makePrivateFolder("runtime"));
    const target = disposable(makeScanTarget());
    const lock = acquireScanLock(target, base);
    assert.ok(lock);
    try {
      const first = openScanWorkspace(base);
      assert.deepEqual(first.leftovers, []);
      const second = openScanWorkspace(base);
      assert.deepEqual(second.leftovers, [first.path]);
      second.remove();
      assert.equal(existsSync(second.path), false);
    } finally {
      lock.release();
    }
    // Neither the project root nor a subfolder can hold the private files for a scan of that project.
    for (const inside of [target, join(target, "src")]) {
      assert.throws(() => acquireScanLock(target, inside), /outside/u);
    }
  });

  it("refuses linked or open private folders and leaves them unchanged", () => {
    const target = disposable(makeScanTarget());
    const open = disposable(makePrivateFolder("open"));
    chmodSync(open, 0o777);
    assert.throws(() => acquireScanLock(target, open), /private/u);
    assert.deepEqual(readdirSync(open), []);
    const link = join(disposable(makePrivateFolder("parent")), "linked");
    symlinkSync(disposable(makePrivateFolder("elsewhere")), link);
    assert.throws(() => acquireScanLock(target, link), /links/u);
  });

  it("refuses to create a cache under a writable parent even with the sticky bit", () => {
    const target = disposable(makeScanTarget());
    const parent = disposable(makePrivateFolder("cache"));
    const folder = join(parent, "goat-flow", "security");
    // A sticky bit still lets other users create entries in a writable parent, so neither mode is safe for the scan folder.
    for (const mode of [0o777, 0o1777]) {
      chmodSync(parent, mode);
      assert.throws(() => acquireScanLock(target, folder), /writable/u);
      assert.equal(existsSync(folder), false);
    }
  });
});

it(
  "requires an executable regular file at the exact preview and copy path",
  { skip: linuxSkip },
  () => {
    const root = disposable(makePrivateFolder("program"));
    const file = join(root, "git");
    const link = join(root, "alias");
    writeFileSync(file, "", { mode: 0o600 });
    assert.throws(() => requireExecutableFile(file));
    chmodSync(file, 0o700);
    requireExecutableFile(file);
    symlinkSync(file, link);
    assert.throws(() => requireExecutableFile(link));
  },
);

describe("scan supervision", { skip: linuxSkip }, () => {
  // Bubblewrap ties its inner process to the outer one late in startup. Until then, killing only the outer one orphans the inner one.
  // This shell never makes that tie, so every run meets the case that a real sandbox meets only for a moment.
  it("ends a worker that would outlive its parent and hold the output open", async () => {
    const marker = `43${process.pid}`;
    const cancel = new AbortController();
    const running = superviseScan(
      { program: "/bin/sh", argv: ["-c", `sleep ${marker} & wait`] },
      SCAN_LIMITS,
      cancel.signal,
    );
    let ending: string;
    let survivors: string[] = [];
    try {
      await pollForWorkers(() => workerPids(marker).length === 1);
      assert.equal(
        workerPids(marker).length,
        1,
        "the worker must have started",
      );
    } finally {
      cancel.abort();
      ending = await Promise.race([
        running.then((outcome) => outcome.ending),
        delay(2000, "still waiting", { ref: false }),
      ]);
      await pollForWorkers(() => workerPids(marker).length === 0);
      survivors = workerPids(marker);
      // A surviving worker would keep the supervisor waiting and stop this suite from finishing.
      for (const id of survivors) process.kill(Number(id), "SIGKILL");
      await running;
    }
    assert.equal(ending, "cancelled");
    assert.deepEqual(survivors, []);
  });
});

describe("sealed execution", { skip: sandboxSkip }, () => {
  it("hides the host environment, home, sockets and network from the scanner", async () => {
    // The scanner may see only the variables the sandbox sets, plus the few that its shell adds for itself.
    const allowed =
      "PATH|HOME|TMPDIR|LANG|PYTHONDONTWRITEBYTECODE|PYTHONNOUSERSITE|SEMGREP_SEND_METRICS|SEMGREP_ENABLE_VERSION_CHECK|SSL_CERT_FILE|PWD|OLDPWD|SHLVL|_";
    // Each check exits with its own code, so a failure names the control that leaked.
    const outcome = await runSandboxed(
      [
        `env | cut -d= -f1 | grep -Evq '^(${allowed})$' && exit 41`,
        `[ -e "${process.env.HOME}/.ssh" ] && exit 42`,
        "[ -e /run ] && exit 43",
        "[ -e /var/run/docker.sock ] && exit 44",
        '[ "$(tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d " ")" = lo ] || exit 45',
        "touch /scan/src/src/run.ts 2>/dev/null && exit 46",
        "touch /scan/rules.yml 2>/dev/null && exit 47",
        // Real Semgrep stops at startup without a certificate list, even though it has no network to use it on.
        '[ -f "$SSL_CERT_FILE" ] || exit 48',
        "printf ok",
      ].join("\n"),
    );
    assert.equal(outcome.exitCode, 0);
    assert.equal(outcome.ending, "exited");
    assert.equal(outcome.stdout.toString("utf8"), "ok");
  });

  it("stops at the time limit and leaves no worker behind", async () => {
    const marker = `41${process.pid}`;
    const outcome = await runSandboxed(
      `setsid sleep ${marker} &\nsleep ${marker}`,
      { wallClockSeconds: 1 },
    );
    assert.equal(outcome.ending, "timed-out");
    await pollForWorkers(() => workerPids(marker).length === 0);
    assert.deepEqual(workerPids(marker), []);
  });

  it("stops every worker when the user cancels", async () => {
    const marker = `42${process.pid}`;
    const cancel = new AbortController();
    const running = runSandboxed(
      `setsid sleep ${marker} &\nsleep ${marker}`,
      {},
      cancel.signal,
    );
    let result;
    try {
      await pollForWorkers(() => workerPids(marker).length === 2);
      assert.equal(
        workerPids(marker).length,
        2,
        "both workers must have started",
      );
    } finally {
      // Even a failed startup assertion must stop the sandbox and wait for the supervisor to finish cleanup.
      cancel.abort();
      result = await running;
    }
    assert.equal(result.ending, "cancelled");
    await pollForWorkers(() => workerPids(marker).length === 0);
    assert.deepEqual(workerPids(marker), []);
  });

  it("stops output floods on either stream without keeping the excess", async () => {
    const flood = await runSandboxed("yes CANARY", { stdoutBytes: 4096 });
    assert.equal(flood.ending, "truncated");
    assert.ok(flood.stdout.length <= 4096);
    const noisy = await runSandboxed("yes CANARY >&2", { stderrBytes: 4096 });
    assert.equal(noisy.ending, "truncated");
    assert.ok(noisy.stderrBytes > 4096);
    assert.equal("stderr" in noisy, false);
  });

  it("stops a scan that starts too many processes or uses too much memory", async () => {
    const many = await runSandboxed(
      "for i in 1 2 3 4 5 6 7 8; do sleep 30 & done; wait",
      { processes: 4 },
    );
    assert.equal(many.ending, "process-limit");
    const heavy = await runSandboxed("sleep 30", { memoryBytes: 1024 });
    assert.equal(heavy.ending, "memory-limit");
  });

  it("caps scratch space inside the sandbox", async () => {
    const outcome = await runSandboxed(
      "head -c 2097152 /dev/zero > /tmp/fill 2>/dev/null && exit 48; printf capped",
      { scratchBytes: 1024 * 1024 },
    );
    assert.equal(outcome.stdout.toString("utf8"), "capped");
  });

  it("charges temporary files and the private home against one allowance", async () => {
    // Each write fits the 1 MiB limit alone. After TMPDIR uses 768 KiB, HOME has too little space for another 512 KiB.
    const outcome = await runSandboxed(
      'head -c 786432 /dev/zero > "$TMPDIR/fill" || exit 1; test -w "$HOME" || exit 2; head -c 524288 /dev/zero > "$HOME/fill" 2>/dev/null && exit 3; printf capped',
      { scratchBytes: 1024 * 1024 },
    );
    assert.equal(outcome.stdout.toString("utf8"), "capped");
  });

  it("passes hostile text as one literal argument because no shell parses it", async () => {
    const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")), {
      script: 'printf "%s|%s" "$#" "$2"',
    });
    const target = disposable(makeScanTarget());
    const workspace = disposable(makePrivateFolder("workspace"));
    const found = discover(target, tool.binDirectory);
    assert.ok(found.program);
    writeFileSync(join(workspace, "rules.yml"), "rules: []\n");
    mkdirSync(join(workspace, "src"));
    const outcome = await superviseScan(
      sandboxCommand({
        programDigests: preview(target, tool.binDirectory).preview.scanner
          .programDigests,
        program: found.program,
        copyRoot: join(workspace, "src"),
        rulesPath: join(workspace, "rules.yml"),
        scannerArguments: ["scan", "$(touch /tmp/injected); `id`"],
        limits: SCAN_LIMITS,
      }),
      SCAN_LIMITS,
    );
    assert.equal(
      outcome.stdout.toString("utf8"),
      "2|$(touch /tmp/injected); `id`",
    );
  });
});
