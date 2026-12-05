/**
 * Checks that an `unstaged` or `worktree` review refuses a CRLF file even when Git would hash a different file in its place.
 *
 * `git hash-object --stdin-paths` unquotes a name that starts with `"` and drops a trailing carriage return, so it can read the sibling `a`.
 * Each case writes a disposable repository that the test context removes.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { capture, git, repository } from "../unit/review-validate.helpers.js";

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
});
