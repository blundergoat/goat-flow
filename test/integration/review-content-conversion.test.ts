/**
 * Checks which line-ending rewrites an `unstaged` or `worktree` review accepts, for example an untouched `.ps1` under `text eol=crlf`.
 *
 * - A file exactly as Git checked it out never blocks the review or appears in the list of changes.
 * - An edited file, or one that cannot be proven untouched, still refuses, and the message names it.
 *
 * Each case writes a disposable repository that the test context removes.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { capture, git, repository } from "../unit/review-validate.helpers.js";

const UNSTAGED = { kind: "unstaged" };
const WORKTREE = {
  kind: "worktree",
  base: "HEAD",
  untracked: { mode: "all-nonignored" },
};

/**
 * Commits an LF `run.ps1` under `text eol=crlf`, lets Git write its CRLF checkout, then edits `src/example.ts`.
 * It writes files and spawns Git only inside the disposable repository.
 *
 * @param test - running test that owns cleanup of the repository
 * @returns repository root where only `src/example.ts` has an edit
 */
function checkoutWithWindowsScript(test: TestContext): string {
  const { root, base } = repository(test);
  writeFileSync(join(root, ".gitattributes"), "*.ps1 text eol=crlf\n");
  writeFileSync(join(root, "run.ps1"), "first\nsecond\n");
  git(root, ["add", ".gitattributes", "run.ps1"]);
  const tree = git(root, ["write-tree"]);
  const head = git(root, ["commit-tree", tree, "-p", base], "add script\n");
  git(root, ["update-ref", "HEAD", head]);
  // Git skips a file that still looks current, so remove the LF copy first and let Git write the CRLF one.
  rmSync(join(root, "run.ps1"));
  git(root, ["checkout-index", "run.ps1"]);
  assert.equal(
    readFileSync(join(root, "run.ps1"), "utf8"),
    "first\r\nsecond\r\n",
  );
  writeFileSync(join(root, "src/example.ts"), "edited\n");
  return root;
}

/** Lists the changed paths a snapshot reports for one source. */
function changedPaths(root: string, source: unknown): string[] {
  return capture(root, source).authority.inventory.map((entry) => entry.path);
}

/** Requires the capture to refuse and name `converting`, such as `run.ps1 has text=set`. */
function assertRefuses(
  root: string,
  source: unknown,
  converting: string,
): void {
  assert.throws(
    () => capture(root, source),
    (error: unknown) =>
      error instanceof Error &&
      error.message.includes(`unsupported content conversion: ${converting}`),
  );
}

describe("review snapshot with an untouched Windows script", () => {
  for (const source of [UNSTAGED, WORKTREE]) {
    it(`lists only the real edit for ${source.kind}`, (test) => {
      const root = checkoutWithWindowsScript(test);
      const plain = capture(root, source);
      assert.deepEqual(
        plain.authority.inventory.map((entry) => entry.path),
        ["src/example.ts"],
      );
      assert.equal(plain.authority.workspace, null);
      assert.equal(plain.checkout.fingerprint, null);

      const live = capture(root, source, true);
      assert.deepEqual(live.authority.inventory, plain.authority.inventory);
      assert.notEqual(live.checkout.fingerprint, null);
      assert.equal(live.checkout.fingerprint, live.authority.workspace);

      // An LF save matches the stored copy, so the list stays the same while the checkout fingerprint records the new bytes on disk.
      writeFileSync(join(root, "run.ps1"), "first\nsecond\n");
      const resaved = capture(root, source, true);
      assert.deepEqual(resaved.authority.inventory, plain.authority.inventory);
      assert.notEqual(resaved.checkout.fingerprint, live.checkout.fingerprint);
    });
  }

  it("compares a staged script with the index for unstaged and with HEAD for worktree", (test) => {
    const root = checkoutWithWindowsScript(test);
    writeFileSync(join(root, "run.ps1"), "staged\r\n");
    git(root, ["add", "run.ps1"]);
    assert.deepEqual(changedPaths(root, UNSTAGED), ["src/example.ts"]);
    assertRefuses(root, WORKTREE, "run.ps1 has text=set");
  });

  it("refuses a script the base never held", (test) => {
    const root = checkoutWithWindowsScript(test);
    writeFileSync(join(root, "added.ps1"), "added\r\n");
    git(root, ["add", "added.ps1"]);
    assert.deepEqual(changedPaths(root, UNSTAGED), ["src/example.ts"]);
    assertRefuses(root, WORKTREE, "added.ps1 has text=set");
  });

  // Each edit leaves a file Git would rewrite and that no longer matches its checkout, so both live reviews must keep refusing.
  const refusals: {
    name: string;
    edit: (root: string) => void;
    converting: string;
    posixOnly?: boolean;
  }[] = [
    {
      name: "an edited CRLF script",
      edit: (root) =>
        writeFileSync(join(root, "run.ps1"), "first\r\nchanged\r\n"),
      converting: "run.ps1 has text=set",
    },
    {
      name: "mixed line endings",
      edit: (root) => writeFileSync(join(root, "run.ps1"), "first\r\nsecond\n"),
      converting: "run.ps1 has text=set",
    },
    {
      name: "a changed executable mode",
      edit: (root) => chmodSync(join(root, "run.ps1"), 0o755),
      converting: "run.ps1 has text=set",
      posixOnly: true,
    },
    {
      // Git reports no change here, but a checkout under `eol=lf` would never write these CRLF bytes.
      name: "a CRLF save under eol=lf after an untouched script",
      edit: (root) => {
        writeFileSync(
          join(root, ".gitattributes"),
          "*.ps1 text eol=crlf\nsrc/*.ts text eol=lf\n",
        );
        git(root, ["add", "src/example.ts"]);
        writeFileSync(join(root, "src/example.ts"), "edited\r\n");
      },
      converting: "src/example.ts has text=set",
    },
    {
      name: "a working-tree encoding",
      edit: (root) =>
        writeFileSync(
          join(root, ".gitattributes"),
          "*.ps1 text eol=crlf working-tree-encoding=UTF-16LE\n",
        ),
      converting: "run.ps1 has working-tree-encoding=UTF-16LE",
    },
    {
      // The setting refuses the whole project, so it is named before any one file, even a file that would refuse by itself.
      name: "core.autocrlf=true beside an edited CRLF script",
      edit: (root) => {
        git(root, ["config", "core.autocrlf", "true"]);
        writeFileSync(join(root, "run.ps1"), "first\r\nchanged\r\n");
      },
      converting: "core.autocrlf=true",
    },
  ];
  for (const { name, edit, converting, posixOnly } of refusals) {
    const skip =
      posixOnly && process.platform === "win32"
        ? "Windows files have no executable bit"
        : false;
    it(`still refuses ${name}`, { skip }, (test) => {
      const root = checkoutWithWindowsScript(test);
      edit(root);
      assertRefuses(root, UNSTAGED, converting);
      assertRefuses(root, WORKTREE, converting);
    });
  }

  it("refuses a filtered script without running its smudge filter", (test) => {
    const root = checkoutWithWindowsScript(test);
    const marker = join(root, "smudge-ran");
    git(root, ["config", "filter.review.smudge", `touch ${marker}; cat`]);
    writeFileSync(
      join(root, ".gitattributes"),
      "*.ps1 text eol=crlf filter=review\n",
    );
    assertRefuses(root, UNSTAGED, "run.ps1 has filter=review");
    assert.equal(existsSync(marker), false);
  });
});

describe("review snapshot line-ending refusal", () => {
  // Each name is one Git rewrites when reading paths from stdin: a leading double quote, then a trailing carriage return.
  for (const name of ['"a"', "a\r"]) {
    it(
      `refuses a CRLF file named ${JSON.stringify(name)} beside an LF file named a`,
      {
        skip:
          process.platform === "win32"
            ? "Windows file names cannot contain double quotes or carriage returns"
            : false,
      },
      (test) => {
        const { root } = repository(test);
        writeFileSync(join(root, ".gitattributes"), "* text=auto eol=lf\n");
        // The LF sibling is the file Git's path reader hashes in place of the selected name, so both hashes would agree.
        writeFileSync(join(root, "a"), "lf\n");
        writeFileSync(join(root, name), "crlf\r\n");
        git(root, ["add", ".gitattributes", "a", name]);
        assert.throws(
          () => capture(root, { kind: "unstaged" }),
          (error: unknown) =>
            error instanceof Error &&
            error.message.includes(
              `unsupported content conversion: ${name} has text=auto`,
            ),
        );
      },
    );
  }

  it(
    "refuses an untouched script whose name Git cannot hash",
    {
      skip:
        process.platform === "win32"
          ? "Windows file names cannot contain double quotes"
          : false,
    },
    (test) => {
      const root = checkoutWithWindowsScript(test);
      writeFileSync(join(root, '"run".ps1'), "first\r\n");
      git(root, ["add", '"run".ps1']);
      assertRefuses(root, UNSTAGED, '"run".ps1 has text=set');
    },
  );
});
