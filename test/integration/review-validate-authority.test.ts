/**
 * Exercises review authority where it meets real Git objects, index entries, files, and CLI processes.
 * Controls distinguish valid selected bytes from substitutions, drift, unsupported sources, and uncredited execution.
 * One finding per report exercises source selection; multi-finding grammar belongs to the validator unit tests.
 *
 * Fixture arrangement may write its disposable repository; snapshots and validation must preserve all fixture bytes and modes.
 */
import { symlinkTestOptions } from "../helpers/symlink-capability.js";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import {
  canonicalReviewJson,
  captureReviewSnapshot,
  parseReviewJson,
  readReviewAnchor,
  readReviewAuthority,
  reviewGateId,
} from "../../src/cli/review-validate-authority.js";
import { parseRetainedReviewAuthority } from "../../src/cli/review-validate-snapshot.js";
import {
  taggedHash,
  type JsonRecord,
  type ReviewAuthoritySnapshot,
} from "../../src/cli/review-validate-common.js";
import {
  CLI_PATH,
  createReviewedProject,
  withIntegrityFields,
  git,
  repository,
  capture,
  fixtureState,
  assertReviewResult,
  reportWithGate,
  report,
  zeroFindingReport,
  revision,
  violationMessages,
} from "../unit/review-validate.helpers.js";

/** One request shape per caller-supplied list, each built from the same three file names in the order given. */
const LISTED_SOURCES: Record<string, (files: string[]) => JsonRecord> = {
  "a file list": (files) => ({
    kind: "paths",
    paths: files.map((path) => ({ path: `src/${path}`, from: "live" })),
  }),
  "an area sample": (files) => ({
    kind: "area",
    roots: ["src"],
    sample: files.map((path) => `src/${path}`),
  }),
  "area roots": (files) => ({
    kind: "area",
    roots: files.map((path) => `roots/${path}`),
    sample: null,
  }),
  "explicit untracked files": (files) => ({
    kind: "worktree",
    base: "HEAD",
    untracked: {
      mode: "explicit",
      paths: files.map((path) => `src/${path}`),
    },
  }),
};

/**
 * Create three names that locale-aware and byte ordering arrange differently.
 * It writes one untracked file and one folder per name into a new disposable repository.
 *
 * @returns fixture root and the names; a case-insensitive disk gets a different third name because it cannot hold both spellings
 */
function listedFiles(test: TestContext): { root: string; names: string[] } {
  const { root } = repository(test);
  writeFileSync(join(root, "src/Name"), "upper\n");
  const names = [
    "Name",
    "é",
    existsSync(join(root, "src/name")) ? "z" : "name",
  ];
  for (const name of names) {
    writeFileSync(join(root, "src", name), `${name}\n`);
    mkdirSync(join(root, "roots", name), { recursive: true });
    writeFileSync(join(root, "roots", name, "file.txt"), `${name}\n`);
  }
  return { root, names };
}

describe("review authority across real repository state", () => {
  for (const [label, source] of Object.entries(LISTED_SOURCES)) {
    // Two reviewers whose shells sort differently must be able to tell that they reviewed the same files.
    it(`gives ${label} the same fingerprint in any order`, (test) => {
      const { root, names } = listedFiles(test);
      const first = capture(root, source(names)).authority;
      const second = capture(root, source([...names].reverse())).authority;
      assert.deepEqual(second, first);
      assertReviewResult(
        root,
        report(second, "Name", second.inventory[0]!.path),
        "pass",
      );
    });

    // Sorting the request must not hide a real difference between two reviews.
    it(`changes the fingerprint when bytes or members of ${label} change`, (test) => {
      const { root, names } = listedFiles(test);
      const { fingerprint } = capture(root, source(names)).authority;
      assert.notEqual(
        capture(root, source(names.slice(1))).authority.fingerprint,
        fingerprint,
      );
      writeFileSync(join(root, "src/Name"), "edited\n");
      writeFileSync(join(root, "roots/Name/file.txt"), "edited\n");
      assert.notEqual(
        capture(root, source(names)).authority.fingerprint,
        fingerprint,
      );
    });
  }

  it("keeps each listed path with its own origin and revision when the list is reordered", (test) => {
    const { root, base } = repository(test);
    writeFileSync(join(root, "src/other.ts"), "other\n");
    const pinned = { path: "src/example.ts", from: "git", revision: base };
    const live = { path: "src/other.ts", from: "live" };
    const { source } = capture(root, {
      kind: "paths",
      paths: [live, pinned],
    }).authority;
    assert.equal(
      canonicalReviewJson((source.requested as JsonRecord).paths),
      canonicalReviewJson([pinned, live]),
    );
  });

  it("changes the fingerprint when one listed path comes from the index, the editor or a commit", (test) => {
    const { root, base } = repository(test);
    const path = "src/example.ts";
    // The bytes match on every side here, so only the declared origin can tell the three reviews apart.
    const fingerprints = [
      { path, from: "live" },
      { path, from: "index" },
      { path, from: "git", revision: base },
    ].map(
      (member) =>
        capture(root, { kind: "paths", paths: [member] }).authority.fingerprint,
    );
    assert.equal(new Set(fingerprints).size, 3);
  });

  // Writes distinct Git, index and editor fixture bytes to check producer compatibility after a later edit.
  it("accepts retained captures for every source variant without recapturing live files", (test) => {
    const { root } = repository(test);
    writeFileSync(join(root, "src/example.ts"), "staged declaration\n");
    git(root, ["add", "src/example.ts"]);
    writeFileSync(join(root, "src/example.ts"), "live declaration\n");
    const sources: JsonRecord[] = [
      { kind: "pr", target: "HEAD", head: "HEAD" },
      { kind: "branch", target: "HEAD", head: "HEAD" },
      { kind: "range", left: "HEAD", right: "HEAD", operator: ".." },
      { kind: "range", left: "HEAD", right: "HEAD", operator: "..." },
      { kind: "commit", commit: "HEAD", parent: null },
      { kind: "staged", base: "HEAD" },
      { kind: "unstaged" },
      { kind: "worktree", base: "HEAD", untracked: { mode: "exclude" } },
      { kind: "area", roots: ["src"], sample: null },
      { kind: "area", roots: ["src"], sample: ["src/example.ts"] },
      ...["live", "index", "git"].map((from) => ({
        kind: "paths",
        paths: [
          {
            path: "src/example.ts",
            from,
            ...(from === "git" ? { revision: "HEAD" } : {}),
          },
        ],
      })),
    ];
    const snapshots = sources.map((source) => capture(root, source).authority);
    writeFileSync(join(root, "src/example.ts"), "a later edit\n");
    for (const snapshot of snapshots)
      assert.deepEqual(
        parseRetainedReviewAuthority(snapshot),
        snapshot,
        JSON.stringify(snapshot.source),
      );
  });

  // Writes Git-backed captures, then changes and rehashes each fixture to exercise contradictory source relationships.
  // Each rehashed capture keeps a valid fingerprint, so only the contradiction can fail it.
  it("rejects rehashed retained captures with contradictory source relationships", (test) => {
    const { root } = repository(test);
    writeFileSync(join(root, "src/example.ts"), "live declaration\n");
    const cases: {
      label: string;
      source: JsonRecord;
      mutate: (snapshot: ReviewAuthoritySnapshot) => void;
    }[] = [
      {
        label: "two-dot base",
        source: { kind: "range", left: "HEAD", right: "HEAD", operator: ".." },
        mutate: (snapshot) => {
          snapshot.source.comparisonBase = "a".repeat(40);
        },
      },
      {
        label: "implicit second parent",
        source: { kind: "commit", commit: "HEAD", parent: null },
        mutate: (snapshot) => {
          snapshot.source.parentNumber = 2;
          snapshot.source.comparisonBase = snapshot.source.head;
        },
      },
      {
        label: "null requested base",
        source: { kind: "staged", base: "HEAD" },
        mutate: (snapshot) => {
          (snapshot.source.requested as JsonRecord).base = null;
        },
      },
      {
        label: "Git path revision",
        source: {
          kind: "paths",
          paths: [{ path: "src/example.ts", from: "git", revision: "HEAD" }],
        },
        mutate: (snapshot) => {
          const current = snapshot.inventory[0].new;
          assert.ok(current.kind === "file");
          current.revision = "a".repeat(40);
        },
      },
      {
        label: "index comparison origin",
        source: { kind: "unstaged" },
        mutate: (snapshot) => {
          const old = snapshot.inventory[0].old;
          assert.ok(old?.kind === "file");
          old.from = "live";
          delete old.blob;
        },
      },
      {
        label: "unchanged comparison",
        source: { kind: "unstaged" },
        mutate: (snapshot) => {
          const { old, new: current } = snapshot.inventory[0];
          assert.ok(old?.kind === "file" && current.kind === "file");
          current.sha256 = old.sha256;
          current.mode = old.mode;
        },
      },
      {
        label: "index outside Git",
        source: { kind: "unstaged" },
        mutate: (snapshot) => {
          snapshot.objectFormat = null;
          snapshot.inventory = [];
        },
      },
    ];
    for (const { label, source, mutate } of cases) {
      const snapshot = capture(root, source).authority;
      mutate(snapshot);
      const { fingerprint: _old, ...unsigned } = snapshot;
      snapshot.fingerprint = taggedHash("authority", unsigned);
      assert.throws(
        () => parseRetainedReviewAuthority(snapshot),
        undefined,
        label,
      );
    }
  });

  // Writes distinct HEAD, staged, and editor contents so the selected byte source is observable; assertReviewResult checks fixture mutation.
  it("uses staged bytes, refuses HEAD/live substitutions, and detects index drift", (test) => {
    const { root } = repository(test);
    writeFileSync(
      join(root, "src/example.ts"),
      "export const stagedOnly = true;\n",
    );
    git(root, ["add", "src/example.ts"]);
    writeFileSync(
      join(root, "src/example.ts"),
      "export const liveOnly = true;\n",
    );
    const { authority } = capture(root, { kind: "staged", base: "HEAD" });
    assertReviewResult(root, report(authority, "stagedOnly"), "pass");
    assertReviewResult(
      root,
      report(authority, "loadConfig"),
      "anchor-unresolved",
    );
    assertReviewResult(
      root,
      report(authority, "liveOnly"),
      "anchor-unresolved",
    );
    git(root, ["add", "src/example.ts"]);
    assertReviewResult(
      root,
      report(authority, "stagedOnly"),
      "authority-drift",
    );
  });

  // Git writes deliberately different index states, proving deletion stays reviewable while unresolved or incomplete staging is refused.
  it("resolves deleted staged files from the old side and rejects unmerged, intent-to-add, and sparse entries", (test) => {
    const { root, base } = repository(test);
    git(root, ["update-index", "--force-remove", "src/example.ts"]);
    assertReviewResult(
      root,
      report(capture(root, { kind: "staged", base: "HEAD" }).authority),
      "pass",
    );
    const blob = git(root, ["rev-parse", `${base}:src/example.ts`]);
    git(
      root,
      ["update-index", "--index-info"],
      `100644 ${blob} 1\tsrc/example.ts\n100644 ${blob} 3\tsrc/example.ts\n`,
    );
    assert.throws(
      () => capture(root, { kind: "staged", base: "HEAD" }),
      /unmerged/u,
    );
    git(root, ["read-tree", base]);
    writeFileSync(join(root, "intent.ts"), "not staged yet\n");
    git(root, ["add", "-N", "intent.ts"]);
    assert.throws(
      () => capture(root, { kind: "staged", base: "HEAD" }),
      /intent-to-add/u,
    );
    git(root, ["read-tree", base]);
    git(root, ["update-index", "--skip-worktree", "src/example.ts"]);
    assert.throws(
      () => capture(root, { kind: "staged", base: "HEAD" }),
      /sparse/u,
    );
  });

  it("fingerprints semantic index flags while ignoring index timestamps", (test) => {
    const { root } = repository(test);
    const before = capture(root, { kind: "staged", base: "HEAD" }).authority;
    git(root, ["update-index", "--refresh"]);
    assert.equal(
      capture(root, { kind: "staged", base: "HEAD" }).authority.index,
      before.index,
    );
    git(root, ["update-index", "--assume-unchanged", "src/example.ts"]);
    assert.notEqual(
      capture(root, { kind: "staged", base: "HEAD" }).authority.index,
      before.index,
    );
  });

  it("binds PR, branch, ranges, and commit parents to actual diverged history", (test) => {
    const { root, base } = repository(test);
    const target = revision(root, { "src/example.ts": "targetTipOnly\n" }, [
      base,
    ]);
    const head = revision(root, { "renamed.ts": "headOnly\n" }, [base]);
    git(root, ["update-ref", "refs/heads/target", target]);
    git(root, ["update-ref", "refs/heads/reviewed", head]);
    /** Capture the diverged tips as one review source kind, with the deleted target file renamed on the head side. */
    const captureDiverged = (kind: string) =>
      capture(root, { kind, target: "target", head: "reviewed" }, false, [
        { old: "src/example.ts", new: "renamed.ts" },
      ]).authority;
    // Both tips diverge from the same base, so using the target tip for a deleted anchor would select the wrong text.
    for (const kind of ["pr", "branch"]) {
      const snapshot = captureDiverged(kind);
      assert.equal(snapshot.source.comparisonBase, base, `${kind} source`);
      assert.equal(snapshot.source.targetTip, target, `${kind} source`);
      assertReviewResult(root, report(snapshot), "pass");
      assertReviewResult(
        root,
        report(snapshot, "targetTipOnly"),
        "anchor-unresolved",
      );
      assertReviewResult(
        root,
        report(snapshot, "loadConfig", "src/example.ts", "old"),
        "pass",
      );
      assertReviewResult(
        root,
        report(snapshot, "headOnly", "renamed.ts", "new"),
        "pass",
      );
    }
    const endpoints = capture(root, {
      kind: "range",
      left: target,
      right: head,
      operator: "..",
    }).authority;
    const mergeBase = capture(root, {
      kind: "range",
      left: target,
      right: head,
      operator: "...",
    }).authority;
    assert.equal(endpoints.source.comparisonBase, target);
    assert.equal(mergeBase.source.comparisonBase, base);
    assertReviewResult(root, report(endpoints, "targetTipOnly"), "pass");
    assertReviewResult(root, report(mergeBase), "pass");
    assertReviewResult(
      root,
      report(
        capture(root, { kind: "commit", commit: base, parent: null }).authority,
      ),
      "pass",
    );
    const merge = revision(root, { "merged.ts": "merged\n" }, [target, head]);
    assert.throws(
      () => capture(root, { kind: "commit", commit: merge, parent: null }),
      /explicit parent/u,
    );
    assert.equal(
      capture(root, { kind: "commit", commit: merge, parent: 2 }).authority
        .source.comparisonBase,
      head,
    );
    assert.throws(
      () => capture(root, { kind: "commit", commit: merge, parent: 3 }),
      /does not exist/u,
    );
    git(root, ["update-ref", "refs/heads/reviewed", target]);
    assertReviewResult(root, report(mergeBase), "pass");
    // The explicit endpoint receipt stays valid; the mutable branch selection must report drift.
    const pinned = capture(root, {
      kind: "branch",
      target: "target",
      head: "reviewed",
    }).authority;
    git(root, ["update-ref", "refs/heads/reviewed", head]);
    assertReviewResult(root, zeroFindingReport(pinned), "authority-drift");
  });

  it("refuses ambiguous merge bases and unresolved endpoints even without findings", (test) => {
    const { root, base } = repository(test);
    const left = revision(root, { "left.ts": "left\n" }, [base]);
    const right = revision(root, { "right.ts": "right\n" }, [base]);
    const firstMerge = revision(root, { "one.ts": "one\n" }, [left, right]);
    const secondMerge = revision(root, { "two.ts": "two\n" }, [right, left]);
    assert.throws(
      () =>
        capture(root, {
          kind: "range",
          left: firstMerge,
          right: secondMerge,
          operator: "...",
        }),
      /multiple merge bases/u,
    );
    assert.throws(
      () =>
        capture(root, {
          kind: "range",
          left: "missing",
          right: base,
          operator: "..",
        }),
      /local Git/u,
    );
    const snapshot = capture(root, {
      kind: "range",
      left: base,
      right: base,
      operator: "..",
    }).authority;
    assertReviewResult(root, zeroFindingReport(snapshot), "pass");
    assertReviewResult(
      root,
      zeroFindingReport(snapshot).replace(/^- Authority snapshot:.*\n/mu, ""),
      "authority-format",
    );
  });

  // These scopes used to discard authority metadata; each must now detect a saved edit independently.
  for (const kind of ["unstaged", "worktree", "paths", "area"]) {
    it(`binds ${kind} bytes and refuses missing authority`, (test) => {
      const { root } = repository(test);
      writeFileSync(join(root, "src/example.ts"), "loadConfig liveChange\n");
      const sources: Record<string, unknown> = {
        unstaged: { kind },
        worktree: { kind, base: "HEAD", untracked: { mode: "all-nonignored" } },
        paths: { kind, paths: [{ path: "src/example.ts", from: "live" }] },
        area: { kind, roots: ["src"], sample: null },
      };
      const snapshot = capture(root, sources[kind]).authority;
      assertReviewResult(root, report(snapshot), "pass");
      assertReviewResult(
        root,
        report(snapshot).replace(/^- Authority snapshot:.*\n/mu, ""),
        "authority-format",
      );
      writeFileSync(join(root, "src/example.ts"), "loadConfig changedAgain\n");
      assertReviewResult(root, report(snapshot), "authority-drift");
    });
  }

  // Writes added, removed, and executable files that distinguish a frozen whole-area selection from a deliberately bounded sample.
  it("detects included membership drift while keeping an area sample bounded", (test) => {
    const { root } = repository(test);
    const worktree = capture(root, {
      kind: "worktree",
      base: "HEAD",
      untracked: { mode: "all-nonignored" },
    }).authority;
    const area = capture(root, {
      kind: "area",
      roots: ["src"],
      sample: null,
    }).authority;
    const sample = capture(root, {
      kind: "area",
      roots: ["src"],
      sample: ["src/example.ts"],
    }).authority;
    writeFileSync(join(root, "src/added.ts"), "added\n");
    assertReviewResult(root, zeroFindingReport(worktree), "authority-drift");
    assertReviewResult(root, report(area), "authority-drift");
    assertReviewResult(root, report(sample), "pass");
  });

  it(
    "detects a changed POSIX executable mode in a selected live file",
    {
      skip:
        process.platform === "win32"
          ? "Win32 chmod cannot change POSIX executable bits"
          : false,
    },
    (test) => {
      const { root } = repository(test);
      const sample = capture(root, {
        kind: "area",
        roots: ["src"],
        sample: ["src/example.ts"],
      }).authority;
      chmodSync(join(root, "src/example.ts"), 0o755);
      assertReviewResult(root, report(sample), "authority-drift");
    },
  );

  it("retains absent explicit paths and rejects unsafe, duplicated, or unsupported selections", async (test) => {
    const root = createReviewedProject(test);
    const absent = capture(root, {
      kind: "paths",
      paths: [{ path: "missing.ts", from: "live" }],
    }).authority;
    assert.deepEqual(absent.inventory[0]?.new, { kind: "absent" });
    assertReviewResult(
      root,
      report(absent, "missing", "missing.ts"),
      "anchor-unresolved",
    );
    assertReviewResult(root, zeroFindingReport(absent), "authority-path");
    // Unsafe spellings cannot be normalized into a different selected file.
    for (const path of [
      "../outside.ts",
      "/absolute.ts",
      "src/../example.ts",
      "src//example.ts",
      "src\\example.ts",
      "C:/example.ts",
    ])
      assert.throws(
        () => capture(root, { kind: "paths", paths: [{ path, from: "live" }] }),
        /unsafe|ambiguous/u,
      );
    assert.throws(
      () =>
        capture(root, {
          kind: "paths",
          paths: [
            { path: "src/example.ts", from: "live" },
            { path: "src/example.ts", from: "live" },
          ],
        }),
      /duplicate/u,
    );
    await test.test("rejects a linked selection", symlinkTestOptions(), () => {
      symlinkSync("src/example.ts", join(root, "linked.ts"));
      assert.throws(
        () =>
          capture(root, {
            kind: "paths",
            paths: [{ path: "linked.ts", from: "live" }],
          }),
        /symlink/u,
      );
    });
  });

  // A tracked link in the disposable repository must not hide independently readable finding evidence.
  it(
    "captures qualified files independently of unrelated unsupported tree entries",
    symlinkTestOptions(),
    (test) => {
      const { root, base } = repository(test);
      symlinkSync("src/example.ts", join(root, "linked.ts"));
      git(root, ["add", "linked.ts"]);
      const head = git(
        root,
        ["commit-tree", git(root, ["write-tree"]), "-p", base],
        "symlink fixture\n",
      );
      const source = {
        kind: "paths",
        paths: [{ path: "src/example.ts", from: "git", revision: head }],
      };
      const snapshot = capture(root, source).authority;
      assertReviewResult(root, report(snapshot), "pass");
      const execution = capture(root, source, true);
      assert.equal(execution.authority.workspace, null);
      assert.match(execution.checkout.reason ?? "", /unsupported/u);
    },
  );

  // Writes different fixture revisions to prove an incompatible selection cannot become an execution workspace on any host.
  it("refuses incompatible execution views without requiring symlinks", (test) => {
    const { root, base } = repository(test);
    const earlier = revision(root, { "src/other.ts": "earlierBytes\n" }, [
      base,
    ]);
    writeFileSync(join(root, "src/other.ts"), "differentLiveBytes\n");
    const mixed = capture(
      root,
      {
        kind: "paths",
        paths: [
          { path: "src/example.ts", from: "live" },
          { path: "src/other.ts", from: "git", revision: earlier },
        ],
      },
      true,
    );
    assert.equal(mixed.authority.workspace, null);
    assert.equal(mixed.checkout.reason, "incompatible-selected-views");
  });

  // Writes one delimiter-bearing filename that exercises the actual Git, index, live-file, and Markdown boundaries together.
  it("preserves special-character paths and escaped anchors literally on Git and live sides", (test) => {
    const { root } = repository(test);
    const path =
      process.platform === "win32"
        ? "src/space apostrophe'tick`é.ts"
        : 'src/space "quote"\tline\npipe|tick`colon:é.ts';
    const literal = 'literal | ` " <tag> &\nsecond line';
    writeFileSync(join(root, path), literal);
    git(root, ["add", "--", path]);
    const head = git(
      root,
      ["commit-tree", git(root, ["write-tree"])],
      "special paths\n",
    );
    // Each qualified origin must resolve the same literal path, with no shell or Markdown delimiter interpretation.
    for (const member of [
      { path, from: "live" },
      { path, from: "index" },
      { path, from: "git", revision: head },
    ]) {
      const snapshot = capture(root, {
        kind: "paths",
        paths: [member],
      }).authority;
      assert.equal(snapshot.inventory[0]?.path, path);
      assert.equal(readReviewAnchor(root, snapshot, path).toString(), literal);
      assertReviewResult(root, report(snapshot, literal, path), "pass");
      assertReviewResult(
        root,
        report(snapshot, literal, path).replace("anchor={", "anchor={broken,"),
        "anchor-format",
      );
    }
  });

  it("prints the required spelling of an anchor that reads as JSON but is not canonical", (test) => {
    const { root } = repository(test);
    const path = "src/panel.tsx";
    const search = "<Panel title={a | b}";
    writeFileSync(join(root, path), `${search} />\n`);
    const snapshot = capture(root, {
      kind: "paths",
      paths: [{ path, from: "live" }],
    }).authority;
    const valid = report(snapshot, search, path);
    const spelling = canonicalReviewJson({ path, search, side: "new" });
    assertReviewResult(root, valid, "pass");
    // Reviewers write plain JSON with a literal tag, their own key order or spaces; each has one accepted spelling.
    for (const written of [
      JSON.stringify({ path, search, side: "new" }),
      JSON.stringify({ side: "new", search, path }),
      spelling.replaceAll('":"', '": "'),
    ]) {
      const malformed = valid.replaceAll(spelling, () => written);
      assertReviewResult(root, malformed, "anchor-format");
      const messages = violationMessages(malformed, root);
      const printed = messages.match(/anchor=(\{.*\})/u)?.[1];
      assert.equal(printed, spelling, messages);
      assertReviewResult(
        root,
        malformed.replaceAll(written, () => printed ?? ""),
        "pass",
      );
    }
    // A wrong side or empty search has no single correct spelling to offer.
    for (const [from, to] of [
      ['"side":"new"', '"side":"right"'],
      [`"search":${canonicalReviewJson(search)}`, '"search":""'],
    ] as const) {
      const malformed = valid.replaceAll(spelling, () =>
        spelling.replace(from, () => to),
      );
      assertReviewResult(root, malformed, "anchor-format");
      assert.doesNotMatch(violationMessages(malformed, root), /anchor=\{/u);
    }
  });

  // A reviewer pastes the printed anchor back into the report, so a comment quoted as evidence must survive in it.
  // It writes an HTML page that holds such comments beside blank indentation.
  it("keeps quoted HTML comments in the printed anchor and refuses blank evidence", (test) => {
    const { root } = repository(test);
    const path = "src/panel.html";
    const indent = " ".repeat(24);
    // The indented line holds as many spaces as the comment, so a repair that lost the comment would still be found in the file.
    writeFileSync(
      join(root, path),
      `<p>one</p> <!-- keep --> <p>two</p>\n${indent}deep\n<!-- When count > 0. -->\n`,
    );
    const snapshot = capture(root, {
      kind: "paths",
      paths: [{ path, from: "live" }],
    }).authority;
    for (const search of [
      "<!-- When count > 0. -->",
      "<p>one</p> <!-- keep --> <p>two</p>",
    ]) {
      const valid = report(snapshot, search, path);
      const spelling = canonicalReviewJson({ path, search, side: "new" });
      assertReviewResult(root, valid, "pass");
      for (const written of [
        JSON.stringify({ path, search, side: "new" }),
        JSON.stringify({ side: "new", search, path }),
      ]) {
        const malformed = valid.replaceAll(spelling, () => written);
        assertReviewResult(root, malformed, "anchor-format");
        const messages = violationMessages(malformed, root);
        assert.equal(
          messages.match(/anchor=(\{.*\})/u)?.[1],
          spelling,
          messages,
        );
      }
    }
    const control = report(snapshot, "<p>one</p>", path);
    const spelling = canonicalReviewJson({
      path,
      search: "<p>one</p>",
      side: "new",
    });
    // Blank evidence and an empty path point at nothing, so neither passes nor gets a spelling to paste.
    for (const unusable of [
      { path, search: indent, side: "new" },
      { side: "new", path, search: indent },
      { side: "new", path: "", search: "<p>one</p>" },
    ]) {
      const malformed = control.replaceAll(spelling, () =>
        JSON.stringify(unusable),
      );
      assertReviewResult(root, malformed, "anchor-format");
      assert.doesNotMatch(violationMessages(malformed, root), /anchor=\{/u);
    }
    // A comment quoted in an ordinary anchor is blanked too. This one is not in the file, but it is as long as the indent.
    const quoted = control.replaceAll(
      `anchor=${spelling}`,
      () => `\`${path}\` (search: "<!-- absent evidence -->")`,
    );
    assertReviewResult(root, quoted, "anchor-unresolved");
    assert.match(violationMessages(quoted, root), /is blank.*backticks/u);
  });

  it("supports unborn staged state and SHA-256 repositories without fake commit IDs", (test) => {
    const root = createReviewedProject(test);
    git(root, ["init", "-q"]);
    git(root, ["add", "src/example.ts"]);
    const staged = capture(root, { kind: "staged", base: "HEAD" }).authority;
    assert.equal(staged.source.base, null);
    assertReviewResult(root, report(staged), "pass");
    assert.throws(
      () => capture(root, { kind: "staged", base: "typo" }),
      /local Git/u,
    );
    const sha256 = repository(test, "sha256");
    const commit = capture(sha256.root, {
      kind: "commit",
      commit: sha256.base,
      parent: null,
    }).authority;
    assert.equal(commit.objectFormat, "sha256");
    assert.equal(sha256.base.length, 64);
    assertReviewResult(sha256.root, report(commit), "pass");
  });

  it("refuses duplicate JSON keys, unsafe numbers, unknown fields, and noncanonical frozen evidence", (test) => {
    const root = createReviewedProject(test);
    assert.throws(
      () => parseReviewJson('{"source":1,"source":2}'),
      /duplicate/u,
    );
    assert.throws(() => parseReviewJson('{"a":1,"\\u0061":2}'), /duplicate/u);
    assert.throws(() => parseReviewJson("9007199254740992"), /safe integer/u);
    // Rounding must not turn a fractional parent choice into an apparently valid integer selection.
    for (const input of [
      "1.00000000000000001",
      "0.99999999999999999",
      "1e-999",
      "2.0000000000000001",
    ])
      assert.throws(() => parseReviewJson(input), /safe integer/u);
    // Ordinary JSON spellings of exact integers remain valid requests before canonical receipt serialization.
    for (const [input, expected] of [
      ["1.0", 1],
      ["100e-2", 1],
      ["0e9999", 0],
    ] as const)
      assert.equal(parseReviewJson(input), expected);
    assert.throws(() => parseReviewJson('"\\ud800"'), /UTF-8/u);
    assert.throws(
      () => capture(root, { kind: "paths", paths: [], extra: true }),
      /expected fields/u,
    );
    const snapshot = capture(root, {
      kind: "paths",
      paths: [{ path: "src/example.ts", from: "live" }],
    }).authority;
    const issues: Parameters<typeof readReviewAuthority>[3] = [];
    readReviewAuthority(JSON.stringify(snapshot, null, 2), root, null, issues);
    assert.equal(issues[0]?.code, "authority-format");
    const full = report(snapshot);
    assertReviewResult(
      root,
      full.replace(
        /^- Authority snapshot:(.*)$/mu,
        "<!-- - Authority snapshot:$1 -->",
      ),
      "authority-format",
    );
    assertReviewResult(
      root,
      `${full}\nAuthority snapshot: ${canonicalReviewJson(snapshot)}\n`,
      "authority-format",
    );
    assertReviewResult(
      root,
      zeroFindingReport(snapshot).replace(
        /^- Authority snapshot:(.*)$/mu,
        "> Authority snapshot:$1",
      ),
      "authority-format",
    );
    assertReviewResult(
      root,
      zeroFindingReport(snapshot).replace('"gates":[]', '"gates": []'),
      "authority-format",
    );
  });

  it("does not run Git content filters and excludes nested/ignored trees from an area", async (test) => {
    const { root } = repository(test);
    const marker = join(root, "filter-ran");
    git(root, ["config", "filter.review.clean", `touch ${marker}`]);
    writeFileSync(join(root, ".gitattributes"), "src/*.ts filter=review\n");
    // The refusal names the converting path and attribute so the reviewer can re-select without reading every attribute.
    assert.throws(
      () => capture(root, { kind: "unstaged" }),
      /unsupported content conversion: src\/example\.ts has filter=review; select staged or explicit raw paths/u,
    );
    assert.equal(existsSync(marker), false);
    writeFileSync(join(root, ".gitignore"), "src/ignored/\n");
    mkdirSync(join(root, "src/ignored"));
    writeFileSync(join(root, "src/ignored/hidden.ts"), "hidden");
    mkdirSync(join(root, "src/nested"));
    git(join(root, "src/nested"), ["init", "-q"]);
    writeFileSync(join(root, "src/nested/other.ts"), "other");
    const area = capture(root, {
      kind: "area",
      roots: ["src"],
      sample: null,
    }).authority;
    assert.deepEqual(
      area.inventory.map((entry) => entry.path),
      ["src/example.ts"],
    );
    assert.equal(
      capture(root, {
        kind: "paths",
        paths: [{ path: "src/ignored/hidden.ts", from: "live" }],
      }).authority.inventory[0]?.new.kind,
      "file",
    );
    await test.test(
      "excludes symlinked area entries",
      symlinkTestOptions(),
      () => {
        symlinkSync("ignored", join(root, "src/linked"));
        const linkedArea = capture(root, {
          kind: "area",
          roots: ["src"],
          sample: null,
        }).authority;
        assert.deepEqual(
          linkedArea.inventory.map((entry) => entry.path),
          ["src/example.ts"],
        );
      },
    );
  });

  // The fixture writes `* text=auto eol=lf`, an LF-only source file and a binary file holding CR bytes, then rewrites the source with CRLF.
  it("refuses a line-ending attribute only when Git's conversion would change the live bytes", (test) => {
    const { root } = repository(test);
    writeFileSync(join(root, ".gitattributes"), "* text=auto eol=lf\n");
    // Git's text=auto treats a file holding NUL as binary, so these CR bytes are never converted and must not refuse.
    writeFileSync(
      join(root, "src/logo.bin"),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
    );
    git(root, ["add", ".gitattributes", "src/logo.bin"]);
    assert.doesNotThrow(() => capture(root, { kind: "unstaged" }));
    assert.doesNotThrow(() =>
      capture(root, {
        kind: "worktree",
        base: "HEAD",
        untracked: { mode: "all-nonignored" },
      }),
    );

    // A CRLF save would be normalised by Git, so the raw comparison would disagree with Git and must refuse, naming the file.
    writeFileSync(join(root, "src/example.ts"), "export const value = 1;\r\n");
    assert.throws(
      () => capture(root, { kind: "unstaged" }),
      /unsupported content conversion: src\/example\.ts has text=auto; select staged or explicit raw paths/u,
    );
  });

  it("uses Git's effective autocrlf setting and boolean spellings for live comparisons", (test) => {
    const { root } = repository(test);
    // Each true spelling enables conversion in Git and must produce the same raw-comparison refusal, naming the spelling Git holds.
    for (const spelling of ["true", "TRUE", "yes", "on", "1", "input"]) {
      git(root, ["config", "core.autocrlf", spelling]);
      assert.throws(
        () => capture(root, { kind: "unstaged" }),
        new RegExp(
          `unsupported content conversion: core\\.autocrlf=${spelling}; select staged or explicit raw paths`,
          "u",
        ),
        spelling,
      );
    }
    // Later configuration wins; an earlier true value cannot block the operator's effective false setting.
    git(root, ["config", "core.autocrlf", "true"]);
    git(root, ["config", "--add", "core.autocrlf", "false"]);
    assert.deepEqual(
      capture(root, { kind: "unstaged" }).authority.inventory,
      [],
    );
    // A shadowed input is not a boolean, so a typed read of every value would refuse this effective false setting.
    git(root, ["config", "--replace-all", "core.autocrlf", "input"]);
    git(root, ["config", "--add", "core.autocrlf", "false"]);
    assert.deepEqual(
      capture(root, { kind: "unstaged" }).authority.inventory,
      [],
    );
  });

  // Each case writes a file whose path or search text contains the anchor marker, which must stay literal evidence.
  it("keeps anchor markers inside ordinary evidence and path metadata literal", (test) => {
    const { root } = repository(test);
    // The reviewer can cite the marker itself or a filename containing it without introducing another escaped anchor.
    for (const [path, search] of [
      ["src/example.ts", "anchor="],
      ["src/example.ts", "prefix anchor=tail"],
      ["src/space anchor=example.ts", "loadConfig"],
    ] as const) {
      writeFileSync(
        join(root, path),
        "loadConfig anchor= prefix anchor=tail\n",
      );
      const snapshot = capture(root, {
        kind: "paths",
        paths: [{ path, from: "live" }],
      }).authority;
      const text = report(snapshot, search, path);
      assertReviewResult(root, text, "pass");
      assertReviewResult(
        root,
        text.replace(" | Harm:", " anchor={broken} | Harm:"),
        "anchor-format",
      );
    }
  });

  it("keeps committed authority stable when the unrelated checkout becomes unsupported", (test) => {
    const { root, base } = repository(test);
    const source = { kind: "commit", commit: base, parent: null };
    const selected = capture(root, source, true);
    git(root, ["update-index", "--skip-worktree", "src/example.ts"]);
    const current = capture(root, source, true);
    assert.deepEqual(current.authority, selected.authority);
    assert.equal(current.checkout.fingerprint, null);
    assert.match(current.checkout.reason ?? "", /sparse/u);
    assertReviewResult(root, report(selected.authority), "pass");
  });

  it(
    "preserves trailing whitespace in the selected repository's directory name",
    {
      skip:
        process.platform === "win32"
          ? "Win32 paths cannot preserve trailing whitespace"
          : false,
    },
    (test) => {
      const parent = createReviewedProject(test);
      const root = join(parent, "reviewed project \t");
      mkdirSync(root);
      mkdirSync(join(root, ".goat-flow/logs/review"), { recursive: true });
      writeFileSync(
        join(root, ".goat-flow/logs/review/goat-review-bundle.fixture.diff"),
        "",
      );
      git(root, ["init", "-q"]);
      writeFileSync(join(root, "example.ts"), "loadConfig\n");
      const snapshot = capture(root, {
        kind: "paths",
        paths: [{ path: "example.ts", from: "live" }],
      }).authority;
      assertReviewResult(
        root,
        report(snapshot, "loadConfig", "example.ts"),
        "pass",
      );
    },
  );
});

describe("review snapshot CLI and gate provenance", () => {
  // Spawns a real CLI process from the reviewed project. It must select stdin or a file, refuse --output and leave the fixture unchanged.
  it("captures stdin and file requests, refuses --output, and leaves the project unchanged", (test) => {
    const { root } = repository(test);
    const request = JSON.stringify({
      schema: "goat-review-request/v1",
      source: {
        kind: "paths",
        paths: [{ path: "src/example.ts", from: "live" }],
      },
    });
    const requestPath = join(root, "request.json");
    writeFileSync(requestPath, request);
    const before = fixtureState(root);
    const snapshot = captureReviewSnapshot(request, root);
    const fullOutput = canonicalReviewJson(snapshot) + "\n";
    // Compare raw stdout, including its final newline, for the default and fingerprint-only forms.
    for (const [args, expected] of [
      [[], fullOutput],
      [[requestPath], fullOutput],
      [["--fingerprint-only"], snapshot.authority.fingerprint + "\n"],
    ] as const) {
      const result = spawnSync(
        process.execPath,
        [
          "--import",
          import.meta.resolve("tsx"),
          CLI_PATH,
          "review",
          "snapshot",
          ...args,
        ],
        { cwd: root, input: request, encoding: "utf8" },
      );
      assert.equal(result.status, 0, `${args.join(" ")}: ${result.stderr}`);
      assert.equal(result.stdout, expected, `args ${JSON.stringify(args)}`);
    }
    const output = join(root, "forbidden.json");
    const refused = spawnSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        CLI_PATH,
        "review",
        "snapshot",
        "--output",
        output,
      ],
      { cwd: root, input: request, encoding: "utf8" },
    );
    assert.equal(refused.status, 2);
    assert.equal(existsSync(output), false);
    assert.deepEqual(fixtureState(root), before);
  });

  it("credits matching execution and retains a real wrong-checkout attempt as an uncredited skip", (test) => {
    const { root, base } = repository(test);
    const selected = capture(
      root,
      { kind: "commit", commit: base, parent: null },
      true,
    );
    assert.equal(selected.checkout.fingerprint, selected.authority.workspace);
    const argv = [
      process.execPath,
      "-e",
      "process.stdout.write(require('node:fs').readFileSync('src/example.ts','utf8'))",
    ];
    const reference = "host:test-selected-source-read";
    const hash = createHash("sha256").update(argv.join("\0")).digest("hex");
    const origin = { kind: "host", reference, sha256: hash };
    const before = fixtureState(root);
    const matching = spawnSync(argv[0]!, argv.slice(1), {
      cwd: root,
      encoding: "utf8",
    });
    assert.equal(matching.status, 0);
    assert.deepEqual(fixtureState(root), before);
    const gate = {
      id: reviewGateId(argv, ".", origin),
      argv,
      cwd: ".",
      origin,
      expectedWorkspace: selected.authority.workspace,
      attempts: [
        {
          number: 1,
          reviewBefore: selected.authority.fingerprint,
          reviewAfter: selected.authority.fingerprint,
          workspaceBefore: selected.checkout.fingerprint,
          workspaceAfter: selected.checkout.fingerprint,
          exitCode: matching.status,
          output: matching.stdout,
        },
      ],
      outcome: "pass",
      reason: null as string | null,
    };
    const gates = {
      schema: "goat-review-gates/v1",
      review: selected.authority.fingerprint,
      trustedBase: null,
      hostInstructions: [{ reference, sha256: hash }],
      gates: [gate],
    };
    // Rebuild the submitted receipt after each execution-state change so validation sees the user's current gate claim.
    const withGates = (): string =>
      reportWithGate(selected.authority, gates, gate);
    assertReviewResult(root, withGates(), "pass");
    writeFileSync(join(root, "src/example.ts"), "workingTreeOnly\n");
    const wrong = capture(
      root,
      { kind: "commit", commit: base, parent: null },
      true,
    );
    assert.equal(wrong.authority.fingerprint, selected.authority.fingerprint);
    assert.notEqual(wrong.checkout.fingerprint, selected.authority.workspace);
    const wrongRun = spawnSync(argv[0]!, argv.slice(1), {
      cwd: root,
      encoding: "utf8",
    });
    assert.equal(wrongRun.stdout, "workingTreeOnly\n");
    gate.attempts[0]!.workspaceBefore = wrong.checkout.fingerprint;
    gate.attempts[0]!.workspaceAfter = wrong.checkout.fingerprint;
    gate.attempts[0]!.output = wrongRun.stdout;
    assertReviewResult(root, withGates(), "gate-state");
    gate.outcome = "skipped";
    gate.reason = "selected-state-mismatch";
    assertReviewResult(root, withGates(), "pass");
    gate.outcome = "pass";
    gate.reason = null;
    gate.attempts[0]!.workspaceBefore = selected.authority.workspace;
    gate.attempts[0]!.workspaceAfter = selected.authority.workspace;
    gate.attempts[0]!.exitCode = null;
    assertReviewResult(root, withGates(), "gate-state");
  });

  it("binds Git command provenance to a separate trusted revision and refuses reviewed instruction substitution", (test) => {
    const { root, base } = repository(test);
    const trusted = revision(
      root,
      { "package.json": '{"scripts":{"test":"node --test"}}\n' },
      [base],
    );
    const head = revision(
      root,
      {
        "src/example.ts": "loadConfig\n",
        "package.json": '{"scripts":{"test":"changed-command"}}\n',
      },
      [trusted],
    );
    const selected = capture(
      root,
      { kind: "commit", commit: head, parent: 1 },
      true,
    ).authority;
    const literal = "node --test";
    const source = git(root, ["show", `${trusted}:package.json`]) + "\n";
    const origin = {
      kind: "git",
      revision: trusted,
      path: "package.json",
      sha256: createHash("sha256").update(source).digest("hex"),
      literal,
    };
    const argv = ["node", "--test"];
    const gate = {
      id: reviewGateId(argv, ".", origin),
      argv,
      cwd: ".",
      origin,
      expectedWorkspace: selected.workspace,
      attempts: [],
      outcome: "skipped",
      reason: "selected-state-mismatch",
    };
    const gates = {
      schema: "goat-review-gates/v1",
      review: selected.fingerprint,
      trustedBase: trusted,
      hostInstructions: [],
      gates: [gate],
    };
    // Rebuild the submitted receipt after each provenance change so reviewed instructions cannot replace the trusted command source.
    const withGates = (): string => reportWithGate(selected, gates, gate);
    assertReviewResult(root, withGates(), "pass");
    origin.revision = head;
    gate.id = reviewGateId(argv, ".", origin);
    assertReviewResult(root, withGates(), "gate-origin");
    origin.revision = trusted;
    gate.id = reviewGateId(argv, ".", origin);
    gates.gates.push(gate);
    assertReviewResult(root, withGates(), "gate-origin");
    gates.gates.pop();
    assertReviewResult(
      root,
      withIntegrityFields(withGates(), { Gates: "run" }),
      "gate-state",
    );
    assertReviewResult(
      root,
      report(selected).replace(
        "- Gates: skipped (not requested)",
        "- Gates: run   ",
      ),
      "gate-state",
    );
  });
});
