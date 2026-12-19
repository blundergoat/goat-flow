/**
 * Check how Gitleaks output and imported reports become leads for review.
 *
 * Verify discovery and the arguments used for file and history scans separately.
 * Search the results for `CANARY` markers from fields that must stay out of reports.
 */
import assert from "node:assert/strict";
import { chmodSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { SCAN_LIMITS } from "../../src/cli/security/contract.js";
import { importGitleaksReport } from "../../src/cli/security/evidence-import.js";
import {
  gitleaksArguments,
  parseGitleaksOutput,
  parseGitleaksReport,
} from "../../src/cli/security/gitleaks-adapter.js";
import {
  discoverGitleaks,
  readGoBuildVersion,
} from "../../src/cli/security/gitleaks-discovery.js";
import {
  gitleaksFinding,
  goBuildRecord,
  installFakeGitleaks,
} from "../helpers/security-fake-gitleaks.js";
import { makePrivateFolder } from "../helpers/security-fake-scanner.js";

const folders: string[] = [];
const COMMIT = "a".repeat(40);
const linuxOnly = process.platform === "linux" ? false : "needs Linux";

/** Register a disposable folder so the suite removes it even when its case fails. */
function disposable(folder: string): string {
  folders.push(folder);
  return folder;
}

after(() => {
  // Discard tool installations and test reports so subsequent runs discover only their own fixtures.
  for (const folder of folders)
    rmSync(folder, { recursive: true, force: true });
});

/** Encode a list of findings as the stand-in prints it. */
function report(findings: unknown[]): Buffer {
  return Buffer.from(JSON.stringify(findings));
}

/** Parse a files-mode report for the selected probe paths with the leaks-found exit status. */
function parseFiles(findings: unknown[], exitCode: number | null = 3) {
  return parseGitleaksOutput(report(findings), {
    exitCode,
    mode: "files",
    selectedPaths: new Set(["app/config.ts", "app/allowed.ts"]),
  });
}

describe("Gitleaks version from the build record", () => {
  it("reads the version a release build records in its link flags", () => {
    const script = Buffer.alloc(48, 0x0a);
    const bytes = Buffer.concat([script, goBuildRecord("8.30.1")]);
    assert.equal(readGoBuildVersion(bytes), "8.30.1");
  });

  it("skips an aligned marker without inline metadata before a complete record", () => {
    const record = goBuildRecord("8.30.1");
    const marker = Buffer.alloc(32);
    record.copy(marker, 0, 0, 14);
    assert.equal(readGoBuildVersion(Buffer.concat([marker, record])), "8.30.1");
  });

  it("finds no version without a record on a 16-byte boundary", () => {
    assert.equal(readGoBuildVersion(Buffer.from("#!/bin/sh\nexit 0\n")), null);
    const misaligned = Buffer.concat([
      Buffer.alloc(5, 0x0a),
      goBuildRecord("8.30.1"),
    ]);
    assert.equal(readGoBuildVersion(misaligned), null);
  });
});

describe("Gitleaks discovery", { skip: linuxOnly }, () => {
  /** Discover the scanner on one PATH for a target outside the tool folder. */
  const discover = (searchPath: string, targetRoot = "/nonexistent-target") =>
    discoverGitleaks({
      targetRoot,
      searchPath,
      platform: "linux",
      userId: process.getuid?.(),
    });

  it("accepts a supported program that only the current user can replace", () => {
    const tool = installFakeGitleaks(disposable(makePrivateFolder("tool")));
    const found = discover(tool.binDirectory);
    assert.equal(found.state, "available", found.problems.join("; "));
    assert.equal(found.version, "8.30.1");
    assert.equal(found.program?.programPath, tool.programPath);
  });

  it("reports an absent, unversioned, old or replaceable program", () => {
    assert.equal(discover("/nonexistent").state, "unavailable");
    const unversioned = installFakeGitleaks(
      disposable(makePrivateFolder("tool")),
      { version: null },
    );
    assert.equal(discover(unversioned.binDirectory).state, "unsupported");
    // Check the unsupported older, prerelease and next-major versions a user might have installed.
    for (const version of ["8.18.4", "8.30.0-rc1", "9.0.0"]) {
      const tool = installFakeGitleaks(disposable(makePrivateFolder("tool")), {
        version,
      });
      const result = discover(tool.binDirectory);
      assert.equal(result.state, "unsupported");
      assert.equal(result.version, version);
      assert.match(result.problems.join(" "), /outside the supported range/u);
    }
    const shared = installFakeGitleaks(disposable(makePrivateFolder("tool")));
    chmodSync(shared.binDirectory, 0o777);
    assert.equal(discover(shared.binDirectory).state, "untrusted");
  });

  it("refuses a program inside the scanned project", () => {
    const target = disposable(makePrivateFolder("target"));
    const tool = installFakeGitleaks(join(target, "tools"));
    assert.equal(discover(tool.binDirectory, target).state, "untrusted");
  });
});

describe("Gitleaks arguments", () => {
  it("turns off target settings, inline allow comments and secret text for both modes", () => {
    // A file scan reads a directory. Only a history scan may ask Git for commits and merge changes.
    for (const [mode, command] of [
      ["files", "dir"],
      ["history", "git"],
    ] as const) {
      const args = gitleaksArguments(mode);
      assert.equal(args[0], command);
      assert.deepEqual(
        args.filter((arg) => arg.startsWith("--log-opts=")),
        mode === "history"
          ? [
              "--log-opts=--full-history --all --diff-filter=uxdb --diff-merges=first-parent",
            ]
          : [],
      );
      // Both modes must apply the same reporting and redaction options even when a project supplies its own settings.
      for (const flag of [
        "--ignore-gitleaks-allow",
        "--redact=100",
        "--report-format=json",
        "--report-path=-",
        "--exit-code=3",
        "--no-banner",
      ])
        assert.ok(args.includes(flag), `${mode} lacks ${flag}`);
      assert.ok(args.some((arg) => arg.startsWith("--gitleaks-ignore-path=")));
      assert.ok(
        !args.some((arg) =>
          /^--(config|verbose|baseline|diagnostics)/u.test(arg),
        ),
      );
      assert.equal(args.at(-1), "/scan/src");
    }
  });
});

describe("Gitleaks output", () => {
  it("keeps only the rule, path and lines of a finding in a selected file", () => {
    const parsed = parseFiles([gitleaksFinding("/scan/src/app/config.ts")]);
    assert.equal(parsed.state, "complete");
    assert.deepEqual(
      parsed.leads.map(({ rule, path, startLine, endLine, severity }) => ({
        rule,
        path,
        startLine,
        endLine,
        severity,
      })),
      [
        {
          rule: "github-pat",
          path: "app/config.ts",
          startLine: 1,
          endLine: 1,
          severity: "UNKNOWN",
        },
      ],
    );
    assert.equal(parsed.coverage.selectedFiles, 2);
    assert.equal(parsed.coverage.scannedFiles, null);
    assert.doesNotMatch(JSON.stringify(parsed), /CANARY|REDACTED/u);
  });

  it("calls an empty report with exit 0 complete and a contradictory one malformed", () => {
    assert.equal(parseFiles([], 0).state, "complete");
    assert.equal(parseFiles([], 0).leads.length, 0);
    assert.equal(parseFiles([], 3).state, "malformed");
    assert.equal(
      parseFiles([gitleaksFinding("/scan/src/app/config.ts")], 0).state,
      "malformed",
    );
  });

  it("returns no leads for an error, an unknown flag, a missing status or broken JSON", () => {
    // An error or missing exit status leaves no usable leads, even when the scanner printed a finding.
    for (const exitCode of [1, 2, 126, null]) {
      const parsed = parseFiles(
        [gitleaksFinding("/scan/src/app/config.ts")],
        exitCode,
      );
      assert.equal(parsed.state, "failed");
      assert.deepEqual(parsed.leads, []);
    }
    // A finding exit code alone cannot turn damaged output into evidence a reviewer can use.
    for (const output of ["[{", '{"findings":[]}', "CANARY-NOT-JSON"]) {
      const parsed = parseGitleaksOutput(Buffer.from(output), {
        exitCode: 3,
        mode: "files",
        selectedPaths: new Set(["app/config.ts"]),
      });
      assert.equal(parsed.state, "malformed");
      assert.doesNotMatch(JSON.stringify(parsed), /CANARY/u);
    }
  });

  it("drops and counts findings with an unselected path, an unsafe rule, bad lines or a commit", () => {
    const parsed = parseFiles([
      gitleaksFinding("/scan/src/app/config.ts"),
      gitleaksFinding("/scan/src/other.ts"),
      gitleaksFinding("/scan/src/app/config.ts", {
        RuleID: "rule [x](CANARY)",
      }),
      gitleaksFinding("/scan/src/app/config.ts", { StartLine: 0 }),
      gitleaksFinding("/scan/src/app/config.ts", { EndLine: "CANARY" }),
      gitleaksFinding("/scan/src/app/config.ts", { Commit: COMMIT }),
      "CANARY-ENTRY",
    ]);
    assert.equal(parsed.state, "partial");
    assert.equal(parsed.leads.length, 1);
    assert.equal(parsed.coverage.droppedEntries, 6);
    assert.doesNotMatch(JSON.stringify(parsed), /CANARY/u);
  });

  it("ties a history lead to its commit and refuses one without a commit", () => {
    const parsed = parseGitleaksOutput(
      report([
        gitleaksFinding("settings.env", { Commit: COMMIT }),
        gitleaksFinding("settings.env"),
      ]),
      { exitCode: 3, mode: "history", selectedPaths: null },
    );
    assert.equal(parsed.state, "partial");
    assert.equal(parsed.leads.length, 1);
    assert.equal(parsed.leads[0]?.commit, COMMIT);
    assert.equal(parsed.coverage.selectedFiles, null);
    assert.doesNotMatch(JSON.stringify(parsed), /CANARY/u);
  });

  it("keeps a lead's identity when its line moves and marks repeats in one file", () => {
    const [first] = parseFiles([
      gitleaksFinding("/scan/src/app/config.ts"),
    ]).leads;
    const moved = parseFiles([
      gitleaksFinding("/scan/src/app/config.ts", { StartLine: 9, EndLine: 9 }),
    ]).leads[0];
    assert.equal(first?.id, moved?.id);
    const history = parseGitleaksOutput(
      report([gitleaksFinding("app/config.ts", { Commit: COMMIT })]),
      { exitCode: 3, mode: "history", selectedPaths: null },
    ).leads[0];
    assert.notEqual(history?.id, first?.id);
    const repeated = parseFiles([
      gitleaksFinding("/scan/src/app/config.ts"),
      gitleaksFinding("/scan/src/app/config.ts", { StartLine: 2, EndLine: 2 }),
    ]);
    assert.deepEqual(
      repeated.leads.map((lead) => lead.ambiguous),
      [true, true],
    );
  });
});

describe("Gitleaks report import", () => {
  it("classifies mixed imports before truncating and ignores rejected commits", () => {
    const files = Array.from({ length: SCAN_LIMITS.leads }, (_, index) =>
      gitleaksFinding(`src/file-${index}.ts`),
    );
    const historical = gitleaksFinding("previous.ts", { Commit: COMMIT });
    // Put the sole commit on either side of the display limit. Both orders describe the same history import.
    for (const entries of [
      [historical, ...files],
      [...files, historical],
    ]) {
      const result = importGitleaksReport(report(entries));
      assert.equal(result.run.mode, "history");
      assert.equal(result.state, "truncated");
      assert.equal(result.leadCount, SCAN_LIMITS.leads);
      assert.equal(result.coverage.droppedEntries, 0);
    }
    // The only commit belongs to a rejected path, so it cannot turn the remaining file match into a history import.
    const partialImport = importGitleaksReport(
      report([files[0], gitleaksFinding("../outside", { Commit: COMMIT })]),
    );
    assert.equal(partialImport.run.mode, "files");
    assert.equal(partialImport.coverage.droppedEntries, 1);
  });

  it("accepts relative paths, refuses absolute ones and keeps no secret field", () => {
    const parsed = parseGitleaksReport(
      report([
        gitleaksFinding("app/config.ts"),
        gitleaksFinding("./app/allowed.ts"),
        gitleaksFinding("/home/someone/app/config.ts"),
        gitleaksFinding("../outside.ts"),
        gitleaksFinding("settings.env", { Commit: COMMIT }),
      ]),
    );
    assert.equal(parsed.state, "partial");
    assert.deepEqual(
      parsed.leads.map((lead) => lead.path),
      ["app/config.ts", "app/allowed.ts", "settings.env"],
    );
    assert.equal(parsed.leads[2]?.commit, COMMIT);
    assert.equal(parsed.coverage.droppedEntries, 2);
    assert.doesNotMatch(JSON.stringify(parsed), /CANARY/u);
  });

  it("calls a report that is not a finding list malformed", () => {
    // Empty input and invalid finding lists must both report a malformed import without echoing their contents.
    for (const text of ["", "{}", "[1, 2", "CANARY"]) {
      const parsed = parseGitleaksReport(Buffer.from(text));
      assert.equal(parsed.state, "malformed");
      assert.doesNotMatch(JSON.stringify(parsed), /CANARY/u);
    }
  });
});
