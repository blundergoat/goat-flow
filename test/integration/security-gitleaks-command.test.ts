/**
 * Exercise file and history approvals through the real CLI with a stand-in for Gitleaks.
 *
 * Use these cases to check what a reviewer must approve again when the scan changes.
 * The stand-in and probe files use `CANARY` markers to detect leaks in stdout, stderr and saved reports.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";

import {
  commitHistoryProbe,
  gitleaksFinding,
  installFakeGitleaks,
  makeSecretTarget,
} from "../helpers/security-fake-gitleaks.js";
import {
  makePrivateFolder,
  missingSandboxTools,
  sandboxSkipReason,
} from "../helpers/security-fake-scanner.js";

const REPOSITORY_ROOT = resolve(import.meta.dirname, "..", "..");
const CLI = join(REPOSITORY_ROOT, "src", "cli", "cli.ts");
const sandboxSkip = sandboxSkipReason();
// The messages for a missing scanner and for a version outside the supported range name this installed guide section.
const OPTIONAL_TOOLS_GUIDE =
  /Optional tools in \.goat-flow\/skill-docs\/playbooks\/README\.md \(added by goat-flow install\)/u;
const linuxSkip = process.platform === "linux" ? false : "needs Linux";
const folders: string[] = [];
const temporary = makePrivateFolder("runtime");
const runtime = join(temporary, "goat-flow", "security");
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
function security(args: string[], searchPath: string, input = "") {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", CLI, "security", ...args],
    {
      cwd: REPOSITORY_ROOT,
      encoding: "utf8",
      input,
      timeout: 60_000,
      env: {
        HOME: process.env.HOME,
        PATH: searchPath,
        TMPDIR: temporary,
        XDG_CACHE_HOME: temporary,
      },
    },
  );
}

/** Flags that choose what one mode scans: the probe folder for files, or the whole repository for history. */
function sourceFlags(mode: "files" | "history"): string[] {
  return mode === "files" ? ["--scope", "app"] : ["--history"];
}

/** Preview one mode and return the parsed preview a person would approve. */
function previewFor(
  target: string,
  searchPath: string,
  mode: "files" | "history",
) {
  const result = security(
    ["preview", target, "--scanner", "gitleaks", ...sourceFlags(mode)],
    searchPath,
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

/** Build the `run` arguments for one mode and digest. */
function runArguments(
  target: string,
  mode: "files" | "history",
  digest: string,
): string[] {
  return [
    "run",
    target,
    "--scanner",
    "gitleaks",
    ...sourceFlags(mode),
    "--authorize",
    digest,
  ];
}

after(() => {
  // Clean up the temporary Git histories and tools so the next run cannot reuse their approvals.
  for (const folder of folders)
    rmSync(folder, { recursive: true, force: true });
});

describe("Gitleaks request usage", () => {
  const refusals: Array<[string, string[], RegExp]> = [
    [
      "history for Semgrep",
      ["preview", ".", "--scanner", "semgrep", "--history"],
      /--history is only for gitleaks/u,
    ],
    [
      "history beside a scope",
      ["preview", ".", "--scanner", "gitleaks", "--history", "--scope", "app"],
      /either --scope or --history/u,
    ],
    [
      "a preview with neither",
      ["preview", ".", "--scanner", "gitleaks"],
      /requires --scope or --history/u,
    ],
    [
      "history on import",
      ["import", ".", "--scanner", "gitleaks", "--input", "-", "--history"],
      /does not accept --history/u,
    ],
  ];
  // Each invalid command must identify the problem and exit with the code that signals a usage error.
  for (const [label, args, message] of refusals) {
    it(`refuses ${label} with exit 2`, () => {
      const result = security(args, "");
      assert.equal(result.status, 2, result.stdout);
      assert.match(result.stderr, message);
    });
  }
});

describe("Gitleaks tools and preview", { skip: linuxSkip }, () => {
  it("lists Gitleaks after Semgrep and explains when it is absent", () => {
    const target = disposable(makeSecretTarget());
    const result = security(["tools", target], "");
    assert.equal(result.status, 0, result.stderr);
    const [, gitleaks] = JSON.parse(result.stdout).scanners;
    assert.equal(gitleaks.name, "gitleaks");
    assert.equal(gitleaks.state, "unavailable");
  });

  /** Read the Gitleaks entry that `security tools` reports for one PATH. */
  function gitleaksTool(searchPath: string) {
    const target = disposable(makeSecretTarget());
    const result = security(["tools", target], searchPath);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).scanners[1];
  }

  // Neither scanner is on PATH, so a notice about Semgrep in this Gitleaks preview would be one the user never asked for.
  it("explains only Gitleaks when a Gitleaks preview finds no scanner", () => {
    const target = disposable(makeSecretTarget());
    const preview = previewFor(target, "", "files");
    const unmet = preview.decision.unmet.join(" ");
    assert.match(unmet, /No gitleaks program was found on PATH\./u);
    assert.match(unmet, /Gitleaks is optional/u);
    assert.match(unmet, /import a report or read the code/u);
    assert.match(unmet, OPTIONAL_TOOLS_GUIDE);
    assert.doesNotMatch(JSON.stringify(preview), /semgrep/iu);
  });

  it("adds nothing for a supported Gitleaks", () => {
    const tool = installFakeGitleaks(disposable(makePrivateFolder("tool")));
    const gitleaks = gitleaksTool(tool.binDirectory);
    assert.equal(gitleaks.state, "available");
    assert.deepEqual(gitleaks.problems, []);
  });

  it("shows an incompatible Gitleaks version beside the supported range", () => {
    const tool = installFakeGitleaks(disposable(makePrivateFolder("tool")), {
      version: "8.29.0",
    });
    const gitleaks = gitleaksTool(tool.binDirectory);
    assert.equal(gitleaks.state, "unsupported");
    const problems = gitleaks.problems.join(" ");
    assert.ok(
      problems.includes(
        `Gitleaks 8.29.0 is outside the supported range ${gitleaks.supportedVersions}.`,
      ),
      problems,
    );
    assert.match(problems, /install a release in that range yourself/u);
    assert.match(problems, OPTIONAL_TOOLS_GUIDE);
    assert.doesNotMatch(problems, /upgrade/iu);
  });

  it("says Gitleaks compatibility is unknown without advising a change", () => {
    const tool = installFakeGitleaks(disposable(makePrivateFolder("tool")), {
      version: null,
    });
    const gitleaks = gitleaksTool(tool.binDirectory);
    assert.equal(gitleaks.state, "unsupported");
    const problems = gitleaks.problems.join(" ");
    assert.match(problems, /cannot tell whether it is compatible/u);
    assert.doesNotMatch(problems, /upgrade|install a release/iu);
  });

  it("previews files with the built-in rules and leaves the project's Gitleaks settings out", () => {
    const tool = installFakeGitleaks(disposable(makePrivateFolder("tool")));
    const target = disposable(makeSecretTarget());
    writeFileSync(join(target, "app", ".gitleaks.toml"), "CANARY = 1\n");
    writeFileSync(join(target, "app", ".gitleaksignore"), "CANARY\n");
    const preview = previewFor(target, tool.binDirectory, "files");
    assert.equal(
      preview.decision.execution,
      missingSandboxTools.length ? "execution-withheld" : "runnable",
      JSON.stringify(preview.decision),
    );
    assert.equal(preview.target.mode, "files");
    assert.equal(preview.target.files, 3);
    assert.equal(preview.coverage.excluded["scanner-setting"], 2);
    assert.equal(preview.rules.source, "gitleaks-built-in");
    assert.equal(preview.rules.trust, "SCANNER-BUILT-IN");
    assert.equal(preview.scanner.arguments[0], "dir");
    assert.doesNotMatch(JSON.stringify(preview), /CANARY/u);
  });

  it("withholds an unborn history but accepts a detached commit without branches", () => {
    const tool = installFakeGitleaks(disposable(makePrivateFolder("tool")));
    const target = disposable(makeSecretTarget());
    const commit = commitHistoryProbe(target);
    const git = join(target, ".git");
    rmSync(join(git, "refs", "heads", "main"));
    const unborn = previewFor(target, tool.binDirectory, "history");
    assert.equal(unborn.decision.execution, "execution-withheld");
    assert.match(unborn.decision.unmet.join(" "), /no commits/u);
    writeFileSync(join(git, "HEAD"), commit + "\n");
    const detached = previewFor(target, tool.binDirectory, "history");
    assert.equal(detached.target.history.refs, 0);
    assert.doesNotMatch(detached.decision.unmet.join(" "), /no commits/u);
  });

  it("previews history separately, with its own digest", () => {
    const tool = installFakeGitleaks(disposable(makePrivateFolder("tool")));
    const target = disposable(makeSecretTarget());
    commitHistoryProbe(target);
    const files = previewFor(target, tool.binDirectory, "files");
    const history = previewFor(target, tool.binDirectory, "history");
    assert.equal(history.target.mode, "history");
    assert.equal(history.scanner.arguments[0], "git");
    assert.equal(history.target.history.refs, 1);
    assert.notEqual(history.previewDigest, files.previewDigest);
  });
});

describe("Gitleaks run", { skip: sandboxSkip }, () => {
  it("returns a files lead without any secret text and removes its copy", () => {
    const tool = installFakeGitleaks(disposable(makePrivateFolder("tool")));
    const target = disposable(makeSecretTarget());
    const { previewDigest } = previewFor(target, tool.binDirectory, "files");
    const result = security(
      runArguments(target, "files", previewDigest),
      tool.binDirectory,
    );
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const scan = JSON.parse(result.stdout);
    assert.equal(scan.state, "complete");
    assert.equal(scan.run.scanner, "gitleaks");
    assert.equal(scan.run.mode, "files");
    assert.equal(scan.run.provenance, "AUTHORIZED-PREVIEW");
    assert.equal(scan.leads[0].path, "app/config.ts");
    assert.doesNotMatch(result.stdout + result.stderr, /CANARY/u);
    assert.deepEqual(readdirSync(runtime), ["scan.lock"]);
    assert.equal(existsSync(join(target, ".goat-flow")), false);
  });

  // Gitleaks rules are part of the program, so both scans use one program and only the project changes between them.
  // Side effects: writes two reports and a new probe file in the disposable project.
  it("follows a files lead from one approved scan to the next", () => {
    const target = disposable(makeSecretTarget());
    const scanned = "/scan/src/app/config.ts";
    const report = JSON.stringify([gitleaksFinding(scanned)]);
    const { binDirectory } = installFakeGitleaks(
      disposable(makePrivateFolder("tool")),
      {
        script: `if grep -q CANARY ${scanned}; then echo '${report}'; exit 3; fi\necho '[]'`,
      },
    );
    const folder = join(target, ".goat-flow", "logs", "security");
    // Preview and approve each scan separately so the comparison uses two independently saved reports.
    for (const name of ["first.md", "second.md"]) {
      const { previewDigest } = previewFor(target, binDirectory, "files");
      const run = security(
        runArguments(target, "files", previewDigest),
        binDirectory,
      );
      assert.equal(run.status, 0, `${name} scan: ${run.stderr}${run.stdout}`);
      const saved = security(
        ["report", target, "--input", "-", "--output", join(folder, name)],
        "",
        run.stdout,
      );
      assert.equal(saved.status, 0, `${name} report: ${saved.stderr}`);
      writeFileSync(
        join(target, "app", "config.ts"),
        "export const token = process.env.TOKEN;\n",
      );
    }
    const compared = security(["compare", target], "");
    assert.equal(compared.status, 0, compared.stderr);
    const { leads } = JSON.parse(compared.stdout);
    assert.equal(leads.length, 1);
    assert.equal(leads[0].presence, "not-reported", leads[0].reason);
    assert.doesNotMatch(compared.stdout, /CANARY/u);
  });

  // Fixture purpose: replacing HEAD with its parent makes Git count one commit unless the sandbox ignores replacement refs.
  // Side effects: writes a packed replacement ref in the disposable repository and runs the scanner inside the sandbox.
  it("returns a history lead tied to its original commit despite Git replacements", () => {
    const target = disposable(makeSecretTarget());
    const added = commitHistoryProbe(target);
    const head = readFileSync(
      join(target, ".git", "refs", "heads", "main"),
      "utf8",
    ).trim();
    writeFileSync(
      join(target, ".git", "packed-refs"),
      `${added} refs/replace/${head}\n`,
    );
    const report = JSON.stringify([
      gitleaksFinding("settings.env", { Commit: added }),
    ]);
    const tool = installFakeGitleaks(disposable(makePrivateFolder("tool")), {
      // Return the canned lead only after Git sees both commits inside the sandbox.
      script: `test "$(git -C /scan/src rev-list --count HEAD)" = 2 || exit 1\necho '${report}'\nexit 3`,
    });
    const { previewDigest } = previewFor(target, tool.binDirectory, "history");
    const result = security(
      runArguments(target, "history", previewDigest),
      tool.binDirectory,
    );
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const scan = JSON.parse(result.stdout);
    assert.equal(scan.run.mode, "history");
    assert.equal(scan.leads[0].commit, added);
    assert.doesNotMatch(result.stdout + result.stderr, /CANARY/u);
  });

  it("never lets a files approval start a history scan", () => {
    const tool = installFakeGitleaks(disposable(makePrivateFolder("tool")));
    const target = disposable(makeSecretTarget());
    commitHistoryProbe(target);
    const { previewDigest } = previewFor(target, tool.binDirectory, "files");
    const result = security(
      runArguments(target, "history", previewDigest),
      tool.binDirectory,
    );
    assert.equal(result.status, 2, result.stdout);
    const scan = JSON.parse(result.stdout);
    assert.equal(scan.state, "withheld");
    assert.equal(scan.run.previewDigest, null);
  });

  it("reports history as partial when Gitleaks logs an error but exits normally", () => {
    // Gitleaks logs a failed Git read to stderr and still exits 0 with an empty report.
    const tool = installFakeGitleaks(disposable(makePrivateFolder("tool")), {
      script: "printf '[]'; printf 'CANARY-ERROR fatal' >&2; exit 0",
    });
    const target = disposable(makeSecretTarget());
    commitHistoryProbe(target);
    const { previewDigest } = previewFor(target, tool.binDirectory, "history");
    const result = security(
      runArguments(target, "history", previewDigest),
      tool.binDirectory,
    );
    assert.equal(result.status, 1, result.stderr + result.stdout);
    const scan = JSON.parse(result.stdout);
    assert.equal(scan.state, "partial");
    assert.match(scan.reasons.join(" "), /Gitleaks reported errors/u);
    assert.doesNotMatch(result.stdout + result.stderr, /CANARY/u);
  });

  it("keeps scanner error text out when Gitleaks fails", () => {
    const tool = installFakeGitleaks(disposable(makePrivateFolder("tool")), {
      script: "echo CANARY-STDOUT; printf 'CANARY-STDERR' >&2; exit 1",
    });
    const target = disposable(makeSecretTarget());
    const { previewDigest } = previewFor(target, tool.binDirectory, "files");
    const result = security(
      runArguments(target, "files", previewDigest),
      tool.binDirectory,
    );
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stdout).state, "failed");
    assert.doesNotMatch(result.stdout + result.stderr, /CANARY/u);
  });
});

describe("Gitleaks import and report", { skip: linuxSkip }, () => {
  it("imports a report as unverified leads without secret fields", () => {
    const target = disposable(makeSecretTarget());
    const result = security(
      ["import", target, "--scanner", "gitleaks", "--input", "-"],
      "",
      JSON.stringify([gitleaksFinding("app/config.ts")]),
    );
    assert.equal(result.status, 0, result.stderr);
    const scan = JSON.parse(result.stdout);
    assert.equal(scan.origin, "imported");
    assert.equal(scan.run.scanner, "gitleaks");
    assert.equal(scan.run.provenance, "UNVERIFIED");
    assert.equal(scan.leads.length, 1);
    assert.doesNotMatch(result.stdout + result.stderr, /CANARY/u);
  });

  it("saves a history lead with rotation guidance and no secret", () => {
    const target = disposable(makeSecretTarget());
    const imported = security(
      ["import", target, "--scanner", "gitleaks", "--input", "-"],
      "",
      JSON.stringify([
        gitleaksFinding("settings.env", { Commit: "d".repeat(40) }),
      ]),
    );
    const reviewed = JSON.parse(imported.stdout);
    const output = join(target, ".goat-flow", "logs", "security", "leaks.md");
    const saved = security(
      ["report", target, "--input", "-", "--output", output],
      "",
      JSON.stringify(reviewed),
    );
    assert.equal(saved.status, 0, saved.stderr);
    const text = readFileSync(output, "utf8");
    assert.match(text, /d{40}/u);
    assert.match(text, /Rotate or revoke/u);
    assert.doesNotMatch(text, /CANARY/u);
    assert.match(text, /^- Scope: not known$/mu);
    const compared = security(["compare", target], "");
    assert.equal(compared.status, 0, compared.stderr);
    const { reports, skipped } = JSON.parse(compared.stdout);
    assert.deepEqual(skipped, []);
    assert.equal(reports[0].mode, "history");
    assert.match(reports[0].limitation, /import/u);
  });
});
