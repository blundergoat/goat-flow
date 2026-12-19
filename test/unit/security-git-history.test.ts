/**
 * Build small Git repositories to check which refs and objects the history preview binds to approval.
 * The scan copy must expose the commit that added the probe even after the next commit removes it.
 * It leaves local hooks and configuration behind and overrides attributes that could hide changes from Git's diff output.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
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

import {
  copyHistory,
  HISTORY_LIMITS,
  selectHistory,
} from "../../src/cli/security/git-history.js";
import { gitleaksArguments } from "../../src/cli/security/gitleaks-adapter.js";
import { readRevision } from "../../src/cli/security/scan-preview.js";
import { commitHistoryProbe } from "../helpers/security-fake-gitleaks.js";
import { makePrivateFolder } from "../helpers/security-fake-scanner.js";
import { symlinkTestOptions } from "../helpers/symlink-capability.js";

const folders: string[] = [];
const gitEnv = {
  PATH: process.env.PATH,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
};

/**
 * Run Git in the disposable repository and return its standard output. Fixture setup writes to the index and creates commits.
 * Error behavior: fail the test on a nonzero exit so later checks cannot use an incomplete fixture.
 */
function runGit(root: string, args: string[]): string {
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    env: gitEnv,
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  return result.stdout;
}

/** Register a disposable folder so the suite removes it even when its case fails. */
function disposable(folder: string): string {
  folders.push(folder);
  return folder;
}

after(() => {
  for (const folder of folders)
    rmSync(folder, { recursive: true, force: true });
});

/** Make a repository whose second commit removed the probe, and return its path and the commit that added it. */
function makeRepository(): { root: string; added: string } {
  const root = disposable(makePrivateFolder("history"));
  return { root, added: commitHistoryProbe(root) };
}

/**
 * List commits in a sanitised copy with no user or system Git configuration.
 * Side effects: starts Git once; `log` reads the copy and writes nothing.
 */
function commitsIn(repository: string): string[] {
  return runGit(repository, ["log", "--all", "--format=%H"]).trim().split("\n");
}

describe("history selection", () => {
  it(
    "keeps type changes from a link to a regular file in history",
    symlinkTestOptions(),
    () => {
      const root = disposable(makePrivateFolder("type-change"));
      writeFileSync(join(root, "regular"), "ordinary file\n");
      symlinkSync("regular", join(root, "link"), "file");
      // Use the actual history filter with Git so the test checks which changes it retains, even if the option text changes.
      const options = gitleaksArguments("history").find((arg) =>
        arg.startsWith("--log-opts="),
      );
      const filter = options
        ?.split(" ")
        .find((option) => option.startsWith("--diff-filter="));
      assert.ok(filter);
      const result = spawnSync(
        "git",
        ["diff", "--no-index", "--name-status", filter, "link", "regular"],
        {
          cwd: root,
          env: gitEnv,
          encoding: "utf8",
        },
      );
      // Unlike the setup commands, this diff must exit 1. The T status distinguishes a type change from a content edit.
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stdout, /^T\s/u);
    },
  );

  it("copies a nested branch without changing its name", () => {
    const { root, added } = makeRepository();
    const folder = join(root, ".git", "refs", "heads", "release");
    mkdirSync(folder);
    writeFileSync(join(folder, "v1.22"), `${added}\n`);
    const copy = join(disposable(makePrivateFolder("copy")), "repo");
    copyHistory(root, selectHistory(root), copy);
    assert.equal(
      readFileSync(join(copy, "refs/heads/release/v1.22"), "utf8"),
      `${added}\n`,
    );
  });

  it(
    "rejects literal backslashes in POSIX loose ref names",
    { skip: process.platform === "win32" },
    () => {
      const { root, added } = makeRepository();
      // On POSIX this is a single filename. Treating the backslash as a separator would silently turn it into a nested branch.
      writeFileSync(
        join(root, ".git", "refs", "heads", "release\\topic"),
        `${added}\n`,
      );
      assert.throws(() => selectHistory(root), /unusual name/u);
    },
  );

  it("asks for a retry when a Git ref lock contains a valid object ID", () => {
    const { root, added } = makeRepository();
    const lock = join(root, ".git", "refs", "heads", "main.lock");
    writeFileSync(lock, `${added}\n`);
    assert.throws(() => selectHistory(root), /ref lock.*retry.*Git/iu);
    assert.equal(readFileSync(lock, "utf8"), `${added}\n`);
  });

  it("rejects invalid dot components in symbolic and packed names", () => {
    const { root, added } = makeRepository();
    const head = join(root, ".git", "HEAD");
    writeFileSync(head, "ref: refs/heads/./main\n");
    assert.throws(() => selectHistory(root), /HEAD is not a branch/u);
    writeFileSync(head, "ref: refs/heads/main\n");
    writeFileSync(
      join(root, ".git", "packed-refs"),
      `${added} refs/heads/./main\n`,
    );
    assert.throws(() => selectHistory(root), /Unsupported packed ref name/u);
  });

  it("resolves only the current packed branch and prefers a loose ref", () => {
    const { root, added } = makeRepository();
    const head = join(root, ".git", "HEAD");
    const mainRevision = readRevision(root);
    // The loose main ref supersedes its packed entry. Listing topic-old first exposes a lookup that matches only the branch prefix.
    const packed = join(root, ".git", "packed-refs");
    const branches = `${added} refs/heads/main\n${mainRevision} refs/heads/topic-old\n${added} refs/heads/topic\n`;
    writeFileSync(packed, branches);
    assert.equal(readRevision(root), mainRevision);
    writeFileSync(head, "ref: refs/heads/topic\n");
    assert.equal(readRevision(root), added);
    // File previews need only the current branch. History selection has to copy every ref.
    writeFileSync(packed, `${branches}${added} refs/tags/@scope/package@1\n`);
    assert.equal(readRevision(root), added);
    assert.throws(() => selectHistory(root), /Unsupported packed ref name/u);
    writeFileSync(packed, `${added} refs/heads/topic extra\n`);
    assert.equal(readRevision(root), "unresolved");
    writeFileSync(packed, branches);
    // A broken loose ref must still prevent the preview from showing a stale packed commit.
    writeFileSync(join(root, ".git", "refs", "heads", "topic"), "broken\n");
    assert.equal(readRevision(root), "unresolved");
  });

  it(
    "refuses linked object stores, pack folders and object files",
    { skip: process.platform === "win32" },
    () => {
      for (const name of [
        "objects",
        "objects/pack",
        `objects/pack/pack-${"a".repeat(40)}.pack`,
      ]) {
        const { root } = makeRepository();
        const path = join(root, ".git", name);
        // Replace only storage in the disposable repository, leaving its refs intact.
        rmSync(path, { force: true, recursive: true });
        symlinkSync(disposable(makePrivateFolder("shared-objects")), path);
        assert.throws(() => selectHistory(root), /object.*link|link.*object/iu);
      }
    },
  );

  it("counts unique loose and packed refs against one limit", () => {
    const { root, added } = makeRepository();
    const packed = join(root, ".git", "packed-refs");
    writeFileSync(
      packed,
      `${added} refs/heads/main\n${added} refs/tags/v1\n^${added}\n`,
    );
    assert.equal(selectHistory(root).refCount, 2);
    writeFileSync(packed, `${added} refs/tags/@scope/package@1\n`);
    assert.throws(() => selectHistory(root), /Unsupported packed ref name/u);
    const tags = Array.from(
      { length: HISTORY_LIMITS.refs },
      (_, index) => `${added} refs/tags/v${index}\n`,
    );
    writeFileSync(packed, tags.join(""));
    assert.throws(() => selectHistory(root), /more than .* refs/u);
  });

  it("binds the refs and object files, and changes when history moves", () => {
    const { root, added } = makeRepository();
    const first = selectHistory(root);
    assert.equal(first.head, "ref: refs/heads/main");
    assert.equal(first.refs.length, 1);
    assert.equal(first.refs[0]?.name, "refs/heads/main");
    assert.ok(first.objects.length > 0);
    assert.equal(first.shallow, false);
    assert.equal(selectHistory(root).digest, first.digest);
    assert.notEqual(first.refs[0]?.id, added);
    writeFileSync(join(root, "later.txt"), "later\n");
    for (const args of [
      ["add", "later.txt"],
      [
        "-c",
        "user.name=probe",
        "-c",
        "user.email=probe@example.invalid",
        "commit",
        "-qm",
        "later",
      ],
    ])
      runGit(root, args);
    assert.notEqual(selectHistory(root).digest, first.digest);
  });

  it("refuses repositories whose objects or settings live elsewhere", () => {
    const linked = disposable(makePrivateFolder("linked"));
    writeFileSync(join(linked, ".git"), "gitdir: /somewhere/else\n");
    assert.throws(() => selectHistory(linked), /own \.git folder/u);
    const borrowed = makeRepository().root;
    writeFileSync(
      join(borrowed, ".git", "objects", "info", "alternates"),
      "/somewhere/else/objects\n",
    );
    assert.throws(() => selectHistory(borrowed), /another repository/u);
    const extended = makeRepository().root;
    const config = join(extended, ".git", "config");
    writeFileSync(
      config,
      `${readFileSync(config, "utf8")}[extensions]\n\tobjectFormat = sha256\n`,
    );
    assert.throws(() => selectHistory(extended), /format extensions/u);
    const plain = disposable(makePrivateFolder("plain"));
    assert.throws(() => selectHistory(plain), /\.git folder/u);
  });

  it("marks a shallow clone, whose older history is missing", () => {
    const { root } = makeRepository();
    writeFileSync(join(root, ".git", "shallow"), `${"b".repeat(40)}\n`);
    assert.equal(selectHistory(root).shallow, true);
  });
});

describe("sanitised history copy", () => {
  it("keeps every commit and leaves configuration, hooks and attributes behind", () => {
    const { root, added } = makeRepository();
    const git = join(root, ".git");
    writeFileSync(
      join(git, "config"),
      `${readFileSync(join(git, "config"), "utf8")}[core]\n\tfsmonitor = CANARY-PROGRAM\n`,
    );
    mkdirSync(join(git, "info"), { recursive: true });
    writeFileSync(join(git, "info", "attributes"), "* -diff CANARY\n");
    writeFileSync(join(git, "hooks", "post-checkout"), "CANARY-HOOK\n");
    const selection = selectHistory(root);
    const copy = join(disposable(makePrivateFolder("copy")), "repo");
    copyHistory(root, selection, copy);
    assert.deepEqual(readdirSync(copy).sort(), [
      "HEAD",
      "config",
      "info",
      "objects",
      "refs",
    ]);
    assert.doesNotMatch(
      readFileSync(join(copy, "config"), "utf8"),
      /CANARY|fsmonitor/u,
    );
    assert.equal(existsSync(join(copy, "hooks")), false);
    // The copy's only attributes are goat-flow's own; the project's info/attributes stays behind.
    assert.deepEqual(readdirSync(join(copy, "info")), ["attributes"]);
    assert.equal(
      readFileSync(join(copy, "info", "attributes"), "utf8"),
      "* diff\n",
    );
    assert.ok(commitsIn(copy).includes(added));
    assert.equal(commitsIn(copy).length, 2);
  });

  // A committed `* binary` line would hide the probe from `git log -p`, which is what Gitleaks reads in a history scan.
  it("shows Git every change even when a committed .gitattributes marks files as binary", () => {
    const { root } = makeRepository();
    // Git reads a bare repository's attributes from HEAD, so this commit would otherwise hide every earlier change too.
    writeFileSync(join(root, ".gitattributes"), "* binary\n");
    for (const args of [
      ["add", ".gitattributes"],
      [
        "-c",
        "user.name=probe",
        "-c",
        "user.email=probe@example.invalid",
        "commit",
        "-qm",
        "mark everything binary",
      ],
    ])
      runGit(root, args);
    const copy = join(disposable(makePrivateFolder("copy")), "repo");
    copyHistory(root, selectHistory(root), copy);
    const patches = runGit(copy, ["log", "-p", "-U0", "--all"]);
    assert.doesNotMatch(patches, /^Binary files/mu);
    assert.match(patches, /^\+TOKEN=CANARY-HISTORY-TOKEN$/mu);
  });

  it("refuses to copy history that changed after it was selected", () => {
    const { root } = makeRepository();
    const selection = selectHistory(root);
    writeFileSync(
      join(root, ".git", "refs", "heads", "main"),
      `${"c".repeat(40)}\n`,
    );
    const copy = join(disposable(makePrivateFolder("copy")), "repo");
    assert.throws(() => copyHistory(root, selection, copy), /changed/u);
  });
});
