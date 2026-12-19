/**
 * Check which Semgrep results reach reviewers, what the importer drops and what a saved report may contain.
 *
 * Every hostile case uses text that a scanned project or a supplied report could control.
 * These cases parse supplied data. The sandbox and command suites cover program execution.
 */
import assert from "node:assert/strict";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { leadFingerprint } from "../../src/cli/security/contract.js";
import {
  importSemgrepReport,
  readSuppliedBytes,
} from "../../src/cli/security/evidence-import.js";
import {
  loadTrustedRules,
  parseSemgrepOutput,
  semgrepArguments,
} from "../../src/cli/security/semgrep-adapter.js";
import { renderSecurityReport } from "../../src/cli/security/security-report.js";
import {
  makePrivateFolder,
  makeScanTarget,
  SEMGREP_FIXTURES,
  semgrepDocument,
  semgrepFinding,
} from "../helpers/security-fake-scanner.js";
import { symlinkTestOptions } from "../helpers/symlink-capability.js";

const RULE = "goat-flow.command-injection.typescript";
const SCANNED = "/scan/src/src/run.ts";
const folders: string[] = [];

/** Parse scanner output as the run would, with `src/run.ts` as the only selected file. */
function parseRun(output: unknown, exitCode = 0) {
  const bytes = Buffer.isBuffer(output)
    ? output
    : Buffer.from(JSON.stringify(output));
  return parseSemgrepOutput(bytes, {
    exitCode,
    expectedVersion: "1.189.0",
    selectedPaths: new Set(["src/run.ts"]),
    ruleIds: new Set([RULE]),
  });
}

/** Import the JSON bytes the command supplies to the adapter. */
function importDocument(document: unknown) {
  return importSemgrepReport(Buffer.from(JSON.stringify(document)));
}

/** Build the reviewed document a person passes to `security report`, starting from one unresolved lead. */
function reviewedDocument(lead: Record<string, unknown> = {}) {
  const imported = importDocument(
    semgrepDocument(["src/run.ts"], [semgrepFinding("src/run.ts")]),
  );
  return { ...imported, leads: [{ ...imported.leads[0], ...lead }] };
}

const FINDING = {
  id: "S-01",
  anchor: "src/run.ts (search: `tar -czf`)",
  authority: "worktree",
  asset: "build host",
  entryToSink: "folder argument to shell",
  trustBoundary: "caller to shell",
  preconditions: "caller controls folder",
  confidence: "CONFIRMED",
  evidenceStatus: "OBSERVED",
  exploitStatus: "REACHABLE",
  findingType: "VULNERABILITY",
  riskDisposition: "OPEN",
  severity: "High",
  proofClass: "STATIC",
  evidenceNeeded: "none",
  blastRadius: "one build host",
  remediation: "use execFile with an argument list",
  proofOfFix: "rerun the same rule and test a hostile folder name",
  exceptionAuthority: "none",
};

after(() => {
  // Remove temporary reports and scanner folders after the suite so later imports start in a clean project.
  for (const folder of folders)
    rmSync(folder, { recursive: true, force: true });
});

describe("fixed Semgrep arguments", () => {
  it("disables uploads, version checks, fixes, Git and source comments", () => {
    const argv = semgrepArguments("/scan/rules.yml", "/scan/src");
    assert.equal(argv[0], "scan");
    // Check each option that keeps the scan local, leaves source files alone or controls what the reviewer receives.
    for (const flag of [
      "--json",
      "--metrics=off",
      "--disable-version-check",
      "--oss-only",
      "--no-autofix",
      "--no-git-ignore",
      "--disable-nosem",
    ]) {
      assert.ok(argv.includes(flag), flag);
    }
    assert.deepEqual(argv.slice(-3), [
      "--project-root",
      "/scan/src",
      "/scan/src",
    ]);
  });

  it("loads three rules only while their packaged digest matches", () => {
    const rules = loadTrustedRules("/somewhere/else");
    assert.equal(rules.trust, "PACKAGED");
    assert.equal(rules.ruleIds.length, 3);
    assert.equal(rules.license, "MIT");
    const swapped = makePrivateFolder("rules");
    folders.push(swapped);
    writeFileSync(join(swapped, "rules.yml"), "rules: []\n");
    writeFileSync(
      join(swapped, "provenance.json"),
      JSON.stringify({ ...rules, sha256: rules.sha256 }),
    );
    assert.throws(
      () => loadTrustedRules("/somewhere/else", swapped),
      /digest/u,
    );
  });

  it("cannot vouch for rules when the package sits inside the target", () => {
    assert.equal(loadTrustedRules("/").trust, "UNVERIFIED");
  });
});

describe("executed output", () => {
  it("returns a complete lead without any source-bearing scanner field", () => {
    const parsed = parseRun(
      semgrepDocument([SCANNED], [semgrepFinding(SCANNED)]),
    );
    assert.equal(parsed.state, "complete");
    assert.deepEqual(parsed.leads, [
      {
        id: leadFingerprint("semgrep", RULE, "src/run.ts"),
        rule: RULE,
        path: "src/run.ts",
        startLine: 6,
        endLine: 6,
        severity: "ERROR",
        ambiguous: false,
        status: "unresolved",
      },
    ]);
    assert.doesNotMatch(JSON.stringify(parsed), /CANARY/u);
  });

  it("keeps a lead's identity when its line moves and marks repeats ambiguous", () => {
    const moved = semgrepFinding(SCANNED, {
      start: { line: 90 },
      end: { line: 91 },
    });
    const parsed = parseRun(
      semgrepDocument([SCANNED], [semgrepFinding(SCANNED), moved]),
    );
    assert.equal(parsed.leads.length, 2);
    assert.equal(parsed.leads[0]?.id, parsed.leads[1]?.id);
    assert.deepEqual(
      parsed.leads.map((lead) => lead.ambiguous),
      [true, true],
    );
  });

  it("calls a clean scan complete only when every selected file was scanned", () => {
    assert.equal(parseRun(semgrepDocument([SCANNED])).state, "complete");
    const unscanned = parseRun(semgrepDocument([]));
    assert.equal(unscanned.state, "partial");
    assert.equal(unscanned.coverage.scannedFiles, 0);
    assert.equal(unscanned.coverage.unscannedFiles, 1);
  });

  // Each row is one way real output can fall short; the state must say which, because only `complete` exits 0.
  const degraded: Array<[string, unknown, number, string]> = [
    [
      "a warning entry",
      semgrepDocument([SCANNED], [], {
        errors: [{ level: "warn", message: "CANARY-ERROR" }],
      }),
      0,
      "partial",
    ],
    ["a fatal exit", semgrepDocument([SCANNED]), 2, "failed"],
    [
      "another version",
      semgrepDocument([SCANNED], [], { version: "1.188.0" }),
      0,
      "malformed",
    ],
    ["missing results", { version: "1.189.0", paths: {} }, 0, "malformed"],
    [
      "truncated JSON",
      Buffer.from('{"version":"1.189.0","res'),
      0,
      "malformed",
    ],
    ["empty output", Buffer.alloc(0), 0, "malformed"],
    ["an array", [], 0, "malformed"],
    [
      "a finding for a file nobody selected",
      semgrepDocument([SCANNED], [semgrepFinding("/scan/src/../../etc/a.ts")]),
      0,
      "partial",
    ],
    [
      "a rule goat-flow did not supply",
      semgrepDocument([SCANNED], [semgrepFinding(SCANNED, { check_id: "x" })]),
      0,
      "partial",
    ],
  ];
  // A scanner can return usable leads alongside errors. Check the state the reviewer sees for each partial or failed run.
  for (const [label, output, exitCode, state] of degraded) {
    it(`reports ${label} as ${state}`, () => {
      const parsed = parseRun(output, exitCode);
      assert.equal(parsed.state, state);
      assert.deepEqual(parsed.leads, []);
      assert.doesNotMatch(JSON.stringify(parsed), /CANARY/u);
    });
  }

  // Fixture invariant: each expect-lead label points to the following source line.
  // The parser must recover exactly those locations from the recorded Semgrep 1.189.0 run without starting the scanner.
  it("matches every labelled fixture line in output recorded from real Semgrep", () => {
    const sources = readdirSync(SEMGREP_FIXTURES).filter((name) =>
      /\.(?:ts|py|php)$/u.test(name),
    );
    const labelled = sources.flatMap((name) =>
      readFileSync(join(SEMGREP_FIXTURES, name), "utf8")
        .split("\n")
        .flatMap((line, index) =>
          line.includes("expect-lead") ? [`src/${name}:${index + 2}`] : [],
        ),
    );
    const parsed = parseSemgrepOutput(
      readFileSync(join(SEMGREP_FIXTURES, "semgrep-1.189.0-output.json")),
      {
        exitCode: 0,
        expectedVersion: "1.189.0",
        selectedPaths: new Set(sources.map((name) => `src/${name}`)),
        ruleIds: new Set(loadTrustedRules("/somewhere/else").ruleIds),
      },
    );
    assert.equal(parsed.state, "complete");
    assert.equal(labelled.length, 20);
    assert.deepEqual(
      parsed.leads.map((lead) => `${lead.path}:${lead.startLine}`).sort(),
      labelled.sort(),
    );
  });

  it("stops at 1,000 leads and says the list is cut short", () => {
    const parsed = parseRun(
      semgrepDocument(
        [SCANNED],
        Array.from({ length: 1001 }, () => semgrepFinding(SCANNED)),
      ),
    );
    assert.equal(parsed.state, "truncated");
    assert.equal(parsed.leads.length, 1000);
  });
});

describe("imported reports", () => {
  it("accepts a supported report but never vouches for it", () => {
    const result = importDocument(
      semgrepDocument(["src/run.ts"], [semgrepFinding("src/run.ts")]),
    );
    assert.equal(result.origin, "imported");
    assert.equal(result.state, "complete");
    assert.equal(result.run.provenance, "UNVERIFIED");
    assert.equal(result.run.snapshotDigest, null);
    assert.equal(result.leads.length, 1);
    assert.doesNotMatch(JSON.stringify(result), /CANARY/u);
  });

  it("counts spaces and Unicode in the scanned list without displaying those paths", () => {
    const paths = ["src/My File.ts", "src/été.ts", "./src/été.ts"];
    const result = importDocument(semgrepDocument(paths));
    assert.equal(result.state, "complete");
    assert.equal(result.coverage.scannedFiles, 2);
    const withLead = importDocument(
      semgrepDocument(paths, [semgrepFinding("src/My File.ts")]),
    );
    assert.equal(withLead.state, "partial");
    assert.deepEqual(withLead.leads, []);
    assert.equal(
      importDocument(semgrepDocument(["../outside.ts"])).state,
      "partial",
    );
  });

  it("drops and counts hostile rule names and paths instead of showing them", () => {
    const escape = String.fromCharCode(27);
    const hostile = [
      { path: "../../etc/passwd" },
      { path: "/etc/passwd" },
      { path: "https://example.invalid/a.ts" },
      { path: "src/[link](javascript:alert).ts" },
      { path: `src/${escape}[31mred.ts` },
      { path: "src/`code`.ts" },
      { path: "src\\windows.ts" },
      { check_id: "rule with CANARY words" },
      { check_id: "" },
      { path: 7 },
      { start: { line: -1 } },
    ].map((change) => semgrepFinding("src/run.ts", change));
    const result = importDocument(semgrepDocument(["src/run.ts"], hostile));
    assert.deepEqual(result.leads, []);
    assert.equal(result.coverage.droppedEntries, hostile.length);
    assert.equal(result.state, "partial");
    assert.doesNotMatch(
      JSON.stringify(result),
      /CANARY|passwd|javascript|example/u,
    );
  });

  it("marks an unsupported scanner version instead of guessing its schema", () => {
    const result = importDocument(
      semgrepDocument(["src/run.ts"], [], { version: "9.0.0" }),
    );
    assert.equal(result.state, "unsupported");
  });

  it("refuses a linked report", symlinkTestOptions(), async () => {
    const target = makeScanTarget();
    folders.push(target);
    const file = join(target, "report.json");
    const link = join(target, "linked.json");
    writeFileSync(file, "{}");
    symlinkSync(file, link, "file");
    await assert.rejects(readSuppliedBytes(target, link, "import"), /import/u);
  });

  it("refuses folders, outside files and oversized reports", async () => {
    const target = makeScanTarget();
    const outside = makePrivateFolder("outside");
    folders.push(target, outside);
    writeFileSync(join(outside, "report.json"), "{}");
    mkdirSync(join(target, "folder.json"));
    writeFileSync(join(target, "big.json"), Buffer.alloc(16 * 1024 * 1024 + 1));
    // A report must be an ordinary file within the project and fit the import limit before the CLI reads it.
    for (const path of [
      join(target, "folder.json"),
      join(target, "big.json"),
      join(outside, "report.json"),
    ]) {
      await assert.rejects(
        readSuppliedBytes(target, path, "import"),
        /import/u,
        path,
      );
    }
  });
});

describe("reviewed report", () => {
  it("keeps an unreviewed lead separate from findings", () => {
    const report = renderSecurityReport(reviewedDocument());
    assert.match(report, /## Unresolved leads/u);
    assert.doesNotMatch(report, /S-01/u);
    assert.match(report, /not a finding/u);
  });

  it("records a verified lead as one S-NN finding with every required field", () => {
    const report = renderSecurityReport(
      reviewedDocument({ status: "verified", finding: FINDING }),
    );
    assert.match(report, /## Verified findings/u);
    assert.match(report, /S-01/u);
    assert.match(report, /use execFile with an argument list/u);
  });

  it("records a refuted lead only with a reason and an anchor", () => {
    const refutation = { reason: "input is fixed", anchor: "src/run.ts" };
    const report = renderSecurityReport(
      reviewedDocument({ status: "refuted", refutation }),
    );
    assert.match(report, /## Refuted leads/u);
    assert.match(report, /input is fixed/u);
  });

  it("rejects a report too large for comparison after UTF-8 encoding", () => {
    const document = reviewedDocument({
      status: "refuted",
      refutation: { reason: "é".repeat(1800), anchor: "src/run.ts" },
    });
    const leads = Array(600).fill(document.leads[0]);
    assert.throws(
      () =>
        renderSecurityReport({ ...document, leads, leadCount: leads.length }),
      /2 MiB/u,
    );
  });

  it("never implies that a withheld scan ran and found nothing", () => {
    const report = renderSecurityReport({
      ...reviewedDocument(),
      state: "withheld",
      leads: [],
      leadCount: 0,
    });
    assert.doesNotMatch(report, /scanner returned no leads/u);
    assert.match(report, /incomplete result/u);
  });

  // The renderer must reject a decision that lacks its required evidence before the CLI can save it.
  const refused: Array<[string, Record<string, unknown>]> = [
    ["verified without a finding", { status: "verified" }],
    [
      "verified with a missing field",
      { status: "verified", finding: { ...FINDING, blastRadius: undefined } },
    ],
    [
      "confirmed without observed evidence",
      {
        status: "verified",
        finding: { ...FINDING, evidenceStatus: "INFERRED" },
      },
    ],
    ["refuted without a reason", { status: "refuted", refutation: {} }],
    [
      "refuted without an anchor",
      {
        status: "refuted",
        refutation: { reason: "Reviewed a local fixture." },
      },
    ],
    ["an edited identity", { id: "0".repeat(64) }],
    ["an unknown status", { status: "cleared" }],
  ];
  // Each incomplete or altered review needs its own failure so the reviewer can see which rule prevents saving.
  for (const [label, change] of refused) {
    it(`refuses a lead marked ${label}`, () => {
      assert.throws(() => renderSecurityReport(reviewedDocument(change)));
    });
  }

  // An edited list can hide or duplicate a lead. The renderer checks the count before the report reaches comparison.
  it("refuses a review that left out, added or uncounted a lead", () => {
    const reviewed = reviewedDocument();
    for (const changed of [
      { ...reviewed, leads: [] },
      { ...reviewed, leads: [...reviewed.leads, ...reviewed.leads] },
      { ...reviewed, leadCount: undefined },
    ])
      assert.throws(() => renderSecurityReport(changed), /Keep every lead/u);
  });

  it("encodes hostile Markdown and control characters, and removes credentials", () => {
    const token = ["gh", "p_", "A".repeat(36)].join("");
    const bidi = String.fromCodePoint(0x202e);
    const report = renderSecurityReport(
      reviewedDocument({
        status: "verified",
        finding: {
          ...FINDING,
          asset: "`<img src=x onerror=alert(1)>` [x](javascript:1)",
          blastRadius: `first line\n## Forged heading ${bidi}`,
          remediation: `rotate ${token}`,
        },
      }),
    );
    assert.doesNotMatch(report, /^## Forged heading/mu);
    assert.equal(report.includes(bidi), false);
    assert.equal(report.includes(token), false);
    assert.match(report, /\\u0060<img/u);
    assert.match(report, /\\u202e/u);
  });

  it("says that incomplete evidence cannot clear the code", () => {
    const partial = {
      ...reviewedDocument(),
      state: "partial",
      leadCount: 0,
      leads: [],
    };
    assert.match(renderSecurityReport(partial), /coverage-degraded/u);
  });
});
