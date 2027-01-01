/**
 * Run the Stop hook in disposable Git repositories and check which changes can end a turn.
 * Cover staged and working copies, renames, ignored paths and files that exceed the scan limits.
 * Batch tests check that an unreadable file cannot hide a finding in another file.
 */
import { resolveExecutable } from "../helpers/restricted-consumer-env.js";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { hookTreeRoot } from "../helpers/hook-entrypoint.js";
import { symlinkTestOptions } from "../helpers/symlink-capability.js";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, it } from "node:test";

import {
  HOOK_PATH,
  FORCE_BASH3_ENV_KEY,
  TEST_AWS_ACCESS_KEY,
  TEST_FINE_GRAINED_GITHUB_TOKEN,
  TEST_SHORT_GITHUB_TOKEN,
  TEST_SHORT_NPM_TOKEN,
  TEST_SLACK_TOKEN,
  TEST_API_TOKEN,
  withTempRepo,
  writeUnmergedFile,
  buildStopPayload,
  writeFile,
  runGit,
  commitAll,
  runHook,
  runWithGitClock,
  makeBinaryBatches,
  withCommandShim,
  withScannerFileFault,
  assertHookIncomplete,
  assertHookAllows,
  assertHookBlocks,
  TEST_CLIENT_SECRET,
  TEST_INI_PASSWORD,
  TEST_PRIVATE_KEY_HEADER,
  TEST_DOCUMENTED_SLACK_PLACEHOLDER,
} from "./post-turn-safety-hook.helpers.js";
// Register the historical rows from this CI entry point.
import "./post-turn-safety-historical-scanner.cases.js";

describe("post-turn safety finding locations", () => {
  it("waits for the end of a hostname or Google key across binary windows", () => {
    // The second 1 MiB read ends inside the hostname or just before the extra character in a longer identifier.
    const splitAtWindow = (prefix: string, suffix: string) =>
      `\0${".".repeat(2 * 1_048_576 - prefix.length - 1)}${prefix}${suffix}\0`;
    withTempRepo((root) => {
      const prefix = ["postgres://reader:", "r9Th2", "@db.inv"].join("");
      writeFile(root, "sample.bin", splitAtWindow(prefix, "alid"));
      writeFile(
        root,
        "long.bin",
        splitAtWindow("AIza" + "aB7_-".repeat(7), "A"),
      );
      assert.equal(runHook(root).status, 0);
      writeFile(root, "sample.bin", splitAtWindow(prefix, "est"));
      const result = runHook(root);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /blocked database password in sample\.bin/u);
    });
  });

  it("blocks secrets inside an unmerged file and conflict markers outside it", () => {
    withTempRepo((root) => {
      const markers = [
        "<<<<<<< ours",
        "left",
        "=======",
        "right",
        ">>>>>>> theirs",
      ].join("\n");
      writeUnmergedFile(
        root,
        "README.md",
        `# fixture\n${markers}\n${TEST_API_TOKEN}\n`,
      );
      writeFile(root, "notes.txt", `title\n\n${markers}\n`);
      const result = runHook(root);
      assert.equal(result.status, 2, result.stderr);
      assert.match(
        result.stderr,
        /blocked API token in README\.md \(line 7\)/u,
      );
      assert.match(
        result.stderr,
        /blocked merge conflict marker in notes\.txt \(line 3\)/u,
      );
      assert.doesNotMatch(
        result.stderr,
        /merge conflict marker in README\.md/u,
      );
      assert.ok(
        result.stderr.includes(
          "Fix findings you introduced. If the change predates your work, belongs to someone else or appears intentional, preserve it and ask the user how to proceed.",
        ),
      );
      assert.ok(!(result.stderr + result.stdout).includes(TEST_API_TOKEN));
      writeFile(root, "README.md", "# fixture\n");
      unlinkSync(join(root, "notes.txt"));
      const cleanText = runHook(root);
      assert.equal(cleanText.status, 0, cleanText.stderr);
      assert.match(cleanText.stderr, /1 unmerged file/u);
    });
  });

  // Side effects: inserts a line before the later hunk, then stages a token and restores its working copy in the disposable repository.
  it("reports the first destination line in each tracked, untracked and staged-only text copy", () => {
    withTempRepo((root) => {
      const lines = Array.from(
        { length: 35 },
        (_, index) => `base ${index + 1}`,
      );
      writeFile(root, "tracked.txt", lines.join("\n") + "\n");
      writeFile(root, "staged.txt", "base\n");
      commitAll(root, "add location fixtures");
      lines.splice(2, 1, "early edit", "extra line");
      lines.splice(26, 2, "plain added line", TEST_API_TOKEN, TEST_API_TOKEN);
      writeFile(root, "tracked.txt", lines.join("\n") + "\n");
      writeFile(
        root,
        "new.txt",
        `one\r\ntwo\r\n${TEST_API_TOKEN}\r\n${TEST_API_TOKEN}`,
      );
      writeFile(root, "staged.txt", `base\nadded\n\n${TEST_API_TOKEN}\n`);
      runGit(root, ["add", "staged.txt"]);
      runGit(root, [
        "restore",
        "--worktree",
        "--source=HEAD",
        "--",
        "staged.txt",
      ]);
      const result = runHook(root);
      assert.equal(result.status, 2, result.stderr);
      for (const [path, expected] of [
        ["tracked.txt", 28],
        ["new.txt", 3],
        ["staged.txt", 4],
      ] as const) {
        assert.ok(
          result.stderr.includes(
            `blocked API token in ${path} (line ${expected})`,
          ),
          result.stderr,
        );
      }
      assert.equal(
        (result.stderr.match(/blocked API token/gu) ?? []).length,
        3,
      );
      assert.ok(!(result.stderr + result.stdout).includes(TEST_API_TOKEN));
    });
  });
});

let nonUtf8NameSkipReason: string | false | undefined;

/**
 * Write and remove one probe file to learn whether this filesystem accepts a name that is not valid UTF-8.
 *
 * @returns skip=false when such names work; otherwise the capability reason, such as APFS refusing the name
 * @throws Unexpected filesystem errors, such as a full temporary drive, rather than hiding them as capability skips
 */
function nonUtf8NameTestOptions(): { skip: string | false } {
  // Undefined means this runner has not probed yet; later cases reuse the result.
  if (nonUtf8NameSkipReason !== undefined)
    return { skip: nonUtf8NameSkipReason };
  // Native Windows paths are Unicode; byte names cannot represent this POSIX-only input.
  if (process.platform === "win32")
    return { skip: "Windows cannot represent non-UTF-8 byte file names" };
  const probeRoot = mkdtempSync(join(tmpdir(), "goat-non-utf8-name-"));
  try {
    writeFileSync(
      Buffer.concat([Buffer.from(`${probeRoot}/name`), Buffer.from([0xff])]),
      "probe\n",
    );
    nonUtf8NameSkipReason = false;
  } catch (error) {
    // Filesystems that require UTF-8 names refuse with EILSEQ or EINVAL; any other error is a real failure.
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EILSEQ" && code !== "EINVAL") throw error;
    nonUtf8NameSkipReason = `filesystem refuses non-UTF-8 file names (${code})`;
  } finally {
    rmSync(probeRoot, { recursive: true, force: true });
  }
  return { skip: nonUtf8NameSkipReason };
}

/**
 * Merge two branches that renamed the same underlined title, leaving the conflict in the working copy.
 *
 * Commits on two branches and starts a merge that stops on the conflict.
 *
 * @param root - committed fixture repository
 * @param underline - heading underline both branches keep; `=======` is also Git's conflict separator
 */
function mergeConflictingTitles(root: string, underline: string): void {
  /**
   * Writes the guide with a new title above the shared underline.
   *
   * @param title - heading text that this branch gives the guide
   * @returns nothing; the working copy holds the new title, uncommitted
   */
  const writeTitle = (title: string) =>
    writeFile(root, "guide.md", `${title}\n${underline}\n\nBody\n`);
  writeTitle("Title");
  commitAll(root, "add guide");
  runGit(root, ["checkout", "-q", "-b", "other"]);
  writeTitle("Their title");
  commitAll(root, "rename title on other");
  runGit(root, ["checkout", "-q", "-"]);
  writeTitle("Our title");
  commitAll(root, "rename title here");
  // A conflicting merge exits 1, which the shared Git helper treats as a broken fixture.
  const settings = [
    "user.name=goat-flow-test",
    "user.email=t@example.invalid",
    // Git for Windows can write the conflicted file with CRLF, which the check below would reject.
    "core.autocrlf=false",
    // A contributor's `diff3` or `zdiff3` setting adds a `|||||||` block, which the check below would also reject.
    "merge.conflictStyle=merge",
  ];
  const merge = spawnSync(
    "git",
    [...settings.flatMap((value) => ["-c", value]), "merge", "other"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(merge.status, 1, `${merge.stdout}${merge.stderr}`);
  assert.match(
    readFileSync(join(root, "guide.md"), "utf8"),
    /^<<<<<<< HEAD\nOur title\n=======\nTheir title\n>>>>>>> other\n/u,
  );
}

describe("post-turn-safety hook: git states and batched scanning", () => {
  // One test per index state, so a failure says whether the secret was staged.
  for (const staged of [false, true]) {
    // It writes a committed file whose textconv driver shows only safe text, then adds a secret to it, staged or not.
    it(`scans raw added content when a textconv driver hides the secret (${staged ? "staged" : "unstaged"})`, () => {
      withTempRepo((root) => {
        writeFile(root, ".gitattributes", "settings.env diff=hidden\n");
        writeFile(root, "settings.env", "safe=1\n");
        runGit(root, [
          "config",
          "diff.hidden.textconv",
          `${JSON.stringify(process.execPath)} -e "process.stdout.write('safe')"`,
        ]);
        commitAll(root, "textconv fixture");
        writeFile(root, "settings.env", `API_KEY=${TEST_API_TOKEN}\n`);
        if (staged) runGit(root, ["add", "settings.env"]);
        assertHookBlocks(root, /API token in settings\.env/u);
      });
    });
  }

  it(
    "scans a regular file replacing a tracked symlink",
    symlinkTestOptions(),
    () => {
      for (const staged of [false, true]) {
        withTempRepo((root) => {
          writeFile(root, "target.txt", "safe\n");
          symlinkSync("target.txt", join(root, "settings.env"));
          commitAll(root, "symlink fixture");
          unlinkSync(join(root, "settings.env"));
          writeFile(root, "settings.env", `API_KEY=${TEST_API_TOKEN}\n`);
          if (staged) runGit(root, ["add", "settings.env"]);
          assertHookBlocks(root, /API token in settings\.env/u);
        });
      }
    },
  );
  /** Confirm the scanner tells the user that declared coverage is incomplete.
   *
   * @param root - fixture repository with a path the hook cannot fully scan
   * @param env - optional fault controls; empty uses normal user commands
   * @returns nothing; a scanner that allows the turn fails the user contract
   */
  function assertIncompleteScan(
    root: string,
    env: Record<string, string> = {},
  ): void {
    assertHookIncomplete(root, { ...env, [FORCE_BASH3_ENV_KEY]: "0" });
  }

  describe("incomplete scan failures", () => {
    it("blocks when the repository root is unavailable", () => {
      const root = mkdtempSync(join(tmpdir(), "goat-flow-post-turn-no-git-"));
      try {
        assertIncompleteScan(root);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("blocks when the reported repository root cannot be entered", () => {
      withTempRepo((root) => {
        withCommandShim(
          resolveExecutable("git"),
          {
            when: { prefix: ["rev-parse", "--show-toplevel"] },
            stdoutEnvironment: "GOAT_FLOW_TEST_MISSING_ROOT",
            status: 0,
          },
          (shimEnv) => {
            assertIncompleteScan(root, {
              ...shimEnv,
              GOAT_FLOW_TEST_MISSING_ROOT: join(root, "missing-root"),
            });
          },
        );
      });
    });

    it("blocks when Git cannot inventory untracked files", () => {
      withTempRepo((root) => {
        writeFile(root, "settings.env", "API_KEY=your_api_key_here\n");
        withCommandShim(
          resolveExecutable("git"),
          {
            when: {
              includes: ["ls-files", "--others", "--exclude-standard", "-z"],
            },
            status: 2,
          },
          (shimEnv) => {
            assertIncompleteScan(root, shimEnv);
          },
        );
      });
    });

    it("blocks when Git cannot produce a tracked diff", () => {
      withTempRepo((root) => {
        writeFile(root, "settings.env", "safe=1\n");
        commitAll(root, "add tracked diff fixture");
        writeFile(root, "settings.env", "safe=2\n");
        withCommandShim(
          resolveExecutable("git"),
          { when: { includes: ["diff", "--unified=0"] }, status: 2 },
          (shimEnv) => {
            assertIncompleteScan(root, shimEnv);
          },
        );
      });
    });

    it("blocks when a native candidate grep fails", () => {
      withTempRepo((root) => {
        writeFile(root, "settings.env", "safe=1\n");
        withScannerFileFault("readFileSync", (environment) =>
          assertIncompleteScan(root, environment),
        );
      });
    });

    it("blocks when the binary-content gate fails", () => {
      withTempRepo((root) => {
        writeFile(root, "settings.env", "safe=1\n");
        withScannerFileFault("readSync", (environment) =>
          assertIncompleteScan(root, environment),
        );
      });
    });

    it("blocks when byte counting fails", () => {
      withTempRepo((root) => {
        writeFile(root, "settings.env", "safe=1\n");
        withScannerFileFault("lstatSync", (environment) =>
          assertIncompleteScan(root, environment),
        );
      });
    });

    it("blocks when selected content disappears after byte counting", () => {
      withTempRepo((root) => {
        withScannerFileFault("vanish", (environment) => {
          writeFile(root, "settings.env", "safe=1\n");
          assertHookIncomplete(root, {
            ...environment,
            [FORCE_BASH3_ENV_KEY]: "0",
          });
        });
      });
    });

    it("blocks when changed-content coverage inventory fails", () => {
      withTempRepo((root) => {
        writeFile(root, "settings.env", "safe=1\n");
        commitAll(root, "add staged size fixture");
        writeFile(root, "settings.env", "safe=2\n");
        runGit(root, ["add", "settings.env"]);
        writeFile(root, "settings.env", "safe=1\n");
        // A failed Git coverage inventory means the user cannot be told every changed path was checked.
        withCommandShim(
          resolveExecutable("git"),
          { when: { includes: ["--numstat"] }, status: 2 },
          (shimEnv) => {
            assertIncompleteScan(root, shimEnv);
          },
        );
      });
    });
  });

  it("allows ignored env files that are not staged", () => {
    withTempRepo((root) => {
      writeFile(root, ".gitignore", ".env\n");
      commitAll(root, "ignore local env");
      writeFile(root, ".env", `AWS_ACCESS_KEY_ID=${TEST_AWS_ACCESS_KEY}\n`);

      assertHookAllows(root);
    });
  });

  it("blocks ignored env files once they are force-staged", () => {
    withTempRepo((root) => {
      writeFile(root, ".gitignore", ".env\n");
      commitAll(root, "ignore local env");
      writeFile(root, ".env", `AWS_ACCESS_KEY_ID=${TEST_AWS_ACCESS_KEY}\n`);
      runGit(root, ["add", "-f", ".env"]);

      assertHookBlocks(root, /AWS access key/u);
    });
  });

  it("does not block unchanged committed content", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "legacy.env",
        `AWS_ACCESS_KEY_ID=${TEST_AWS_ACCESS_KEY}\n`,
      );
      commitAll(root, "legacy committed content");

      assertHookAllows(root);
    });
  });

  it("warns on limited coverage for an untracked binary", () => {
    withTempRepo((root) => {
      writeFile(root, "binary.dat", Buffer.from([0, 1, 2]));
      const result = runHook(root);
      assert.equal(result.status, 0, result.stderr);
      assert.match(
        String(result.stderr),
        /1 binary file checked.*Full text coverage unavailable/u,
      );
    });
  });

  // Fixture: writes one untracked text file just past the 1 MiB scan limit, with a key after the limit.
  // The first and the repeated Stop must both name the limit and how to raise it, without ending the repeat.
  it("reports an oversized untracked file as incomplete and names its size limit on every Stop", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "large.txt",
        `${"a".repeat(1024 * 1024 + 1)}\n${TEST_AWS_ACCESS_KEY}\n`,
      );
      assertIncompleteScan(root);
      const first = runHook(root, {}, buildStopPayload("large-file", false));
      const repeated = runHook(root, {}, buildStopPayload("large-file", true));
      for (const [stop, result] of [
        ["first", first],
        ["repeated", repeated],
      ] as const) {
        assert.equal(result.status, 2, `${stop}: ${result.stderr}`);
        assert.match(
          result.stderr,
          /large\.txt \(\d+ bytes; limit 1048576;/u,
          stop,
        );
        assert.match(
          result.stderr,
          /review the file and raise GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES if appropriate/u,
          stop,
        );
        assert.doesNotMatch(result.stderr, /ending repeated Stop/u, stop);
      }
    });
  });

  it("allows rename and delete-only changes without content findings", () => {
    withTempRepo((root) => {
      writeFile(root, "old.txt", "safe\n");
      writeFile(root, "delete-me.txt", "safe\n");
      commitAll(root, "add files");
      runGit(root, ["mv", "old.txt", "new.txt"]);
      rmSync(join(root, "delete-me.txt"));

      assertHookAllows(root);
    });
  });

  // The batched scanner reads diffs and file contents through pre-filtering
  // greps instead of a per-line bash loop. Each case below pins a behaviour
  // that batching could silently change while the headline detectors still
  // pass: line bytes, path attribution, and diff-frame parsing.
  describe("batched scanning preserves per-line semantics", () => {
    // A Windows-edited conflict must block just like the same user's LF file; the fixture writes that CRLF file into a temporary repository.
    it("detects CRLF merge markers after normalizing the line ending", () => {
      withTempRepo((root) => {
        writeFile(
          root,
          "conflict.txt",
          "<<<<<<< HEAD\r\nleft\r\n=======\r\nright\r\n>>>>>>> branch\r\n",
        );
        assertHookBlocks(root, /merge conflict marker/u);
      });
    });

    it("still detects LF merge markers in the same shape", () => {
      withTempRepo((root) => {
        writeFile(
          root,
          "conflict.txt",
          "<<<<<<< HEAD\nleft\n=======\nright\n>>>>>>> branch\n",
        );

        assertHookBlocks(root, /merge conflict marker/u);
      });
    });

    it("attributes findings to paths that git reports quoted or with spaces", () => {
      withTempRepo((root) => {
        // Non-ASCII paths come back C-quoted from git unless quotepath is off,
        // and spaces break naive header splitting; both must resolve to the
        // real path in the finding message.
        writeFile(root, "café.env", "password=Zx9AbCdEf123456\n");
        writeFile(root, "my config.env", "password=Zx9AbCdEf654321\n");

        const result = assertHookBlocks(
          root,
          /credential assignment \(password\) in café\.env/u,
        );
        assert.match(
          result.stderr,
          /credential assignment \(password\) in my config\.env/u,
        );
      });
    });

    it("does not read added content as diff frame headers", () => {
      withTempRepo((root) => {
        // An untracked file whose own text mimics diff headers must still be
        // scanned as content, and must not retarget findings to a fake path.
        writeFile(
          root,
          "fake.txt",
          [
            "+++ b/somewhere.env",
            `+${TEST_AWS_ACCESS_KEY}`,
            "@@ -1,2 +3,4 @@",
            "",
          ].join("\n"),
        );

        const result = assertHookBlocks(root, /AWS access key in fake\.txt/u);
        assert.doesNotMatch(result.stderr, /somewhere\.env/u);
      });
    });

    it("keeps findings attributed per file across a batched diff", () => {
      withTempRepo((root) => {
        writeFile(root, "one.env", "safe=1\n");
        writeFile(root, "two.env", "safe=2\n");
        writeFile(root, "three.env", "safe=3\n");
        commitAll(root, "add env files");
        writeFile(
          root,
          "one.env",
          `safe=1\nAWS_ACCESS_KEY_ID=${TEST_AWS_ACCESS_KEY}\n`,
        );
        writeFile(root, "two.env", "safe=2\nharmless=value\n");
        writeFile(
          root,
          "three.env",
          `safe=3\nSLACK_BOT_TOKEN=${TEST_SLACK_TOKEN}\n`,
        );

        const result = assertHookBlocks(root, /AWS access key in one\.env/u);
        assert.match(result.stderr, /Slack token in three\.env/u);
        assert.doesNotMatch(result.stderr, /two\.env/u);
      });
    });
  });

  describe("scanner finding rules", () => {
    // Selects the scanner's native result variant, not the "fallback" label the switch can still request.
    const nativeScannerEnv = { [FORCE_BASH3_ENV_KEY]: "0" };

    /**
     * Confirms the Stop result and explanation the user receives for one fixture.
     *
     * @param root - non-empty fixture root the scanner inspects
     * @param expectedStatus - 0 allows the turn; 2 means the user sees a block
     * @param expectedPattern - optional explanation; absent checks the outcome only
     * @param env - optional scanner controls; empty uses normal user commands
     * @returns nothing; an unexpected outcome or explanation fails the active test
     */
    function assertScannerResult(
      root: string,
      expectedStatus: 0 | 2,
      expectedPattern?: RegExp,
      env: Record<string, string> = {},
    ): void {
      const result = runHook(root, {
        ...env,
        GOAT_FLOW_POST_TURN_SAFETY_FORCE_BASH3_FALLBACK: "0",
      });
      const diagnostics = `status=${result.status}\nstderr:\n${result.stderr}`;

      assert.equal(result.status, expectedStatus, diagnostics);
      if (expectedPattern) {
        assert.match(result.stderr, expectedPattern, diagnostics);
      }
    }

    it("blocks fine-grained GitHub tokens", () => {
      withTempRepo((root) => {
        writeFile(
          root,
          "tokens.env",
          `GITHUB_TOKEN=${TEST_FINE_GRAINED_GITHUB_TOKEN}\n`,
        );

        assertScannerResult(root, 2, /GitHub token/u);
      });
    });

    it("blocks a double-quoted credential terminated by a semicolon", () => {
      withTempRepo((root) => {
        writeFile(
          root,
          "deploy.sh",
          'export DB_PASSWORD="correct-horse-battery-staple";\n',
        );

        assertScannerResult(root, 2, /credential assignment/u);
      });
    });

    it("blocks a single-quoted credential terminated by a semicolon", () => {
      withTempRepo((root) => {
        writeFile(
          root,
          "deploy.sh",
          "export DB_PASSWORD='correct-horse-battery-staple';\n",
        );

        assertScannerResult(root, 2, /credential assignment/u);
      });
    });

    // Both common Git path shapes must decode to the file name the user recognizes.
    for (const path of ["space name.env", "café.env"]) {
      it(`decodes the Git diff header for ${path}`, () => {
        withTempRepo((root) => {
          writeFile(root, path, "safe=1\n");
          commitAll(root, `add ${path}`);
          writeFile(root, path, `OPENAI_API_KEY=${TEST_API_TOKEN}\n`);

          assertHookBlocks(root, new RegExp(`API token in ${path}`, "u"), {
            [FORCE_BASH3_ENV_KEY]: "0",
          });
        });
      });
    }

    it(
      "recognizes a config file whose name has both a space and a quote",
      {
        skip:
          process.platform === "win32" && "Windows names cannot hold a quote",
      },
      () => {
        withTempRepo((root) => {
          // Git quotes this name in the diff and also ends the line with a tab.
          const path = 'my "prod" db.env';
          writeFile(root, path, "safe=1\n");
          commitAll(root, "add quoted name");
          writeFile(root, path, `DB_PASSWORD=${TEST_CLIENT_SECRET}\n`);
          assertScannerResult(
            root,
            2,
            /credential assignment \(DB_PASSWORD\) in my "prod" db\.env \(line 1\)\n/u,
          );
        });
      },
    );

    it("does not join conflict markers from two files", () => {
      withTempRepo((root) => {
        writeFile(root, "a.txt", "safe\n");
        writeFile(root, "b.txt", "safe\n");
        commitAll(root, "add two files");
        writeFile(root, "a.txt", "safe\n<<<<<<< HEAD\n");
        writeFile(root, "b.txt", "safe\n>>>>>>> branch\n");
        assertScannerResult(root, 0);
      });
    });

    it("pins mnemonic Git diff prefixes", () => {
      withTempRepo((root) => {
        writeFile(root, "mnemonic.env", "safe=1\n");
        commitAll(root, "add mnemonic prefix fixture");
        runGit(root, ["config", "diff.mnemonicPrefix", "true"]);
        writeFile(root, "mnemonic.env", `API_KEY=${TEST_API_TOKEN}\n`);

        assertScannerResult(root, 2, /API token in mnemonic\.env/u);
      });
    });

    it("pins custom Git diff source and destination prefixes", () => {
      withTempRepo((root) => {
        writeFile(root, "custom.env", "safe=1\n");
        commitAll(root, "add custom prefix fixture");
        runGit(root, ["config", "diff.srcPrefix", "before/"]);
        runGit(root, ["config", "diff.dstPrefix", "after/"]);
        writeFile(root, "custom.env", `API_KEY=${TEST_API_TOKEN}\n`);

        assertScannerResult(root, 2, /API token in custom\.env/u);
      });
    });

    it("combines staged and unstaged conflict-marker state", () => {
      withTempRepo((root) => {
        writeFile(root, "conflict.txt", "safe\n");
        commitAll(root, "add conflict fixture");
        writeFile(root, "conflict.txt", "<<<<<<< HEAD\nleft\n=======\n");
        runGit(root, ["add", "conflict.txt"]);
        writeFile(
          root,
          "conflict.txt",
          "<<<<<<< HEAD\nleft\n=======\nright\n>>>>>>> branch\n",
        );

        assertScannerResult(root, 2, /merge conflict marker/u);
      });
    });

    for (const underline of ["=======", "-------"]) {
      it(`warns about an unmerged title above a ${underline} underline and blocks the markers once staged`, () => {
        withTempRepo((root) => {
          mergeConflictingTitles(root, underline);
          // Git reports a `=======` separator as the unchanged underline, so it never appears among the added lines.
          assertScannerResult(root, 0, /1 unmerged file/u);
          runGit(root, ["add", "guide.md"]);
          assertScannerResult(root, 2, /merge conflict marker in guide\.md/u);
        });
      });
    }

    it("allows a new heading underline and blocks a marker pair without a separator", () => {
      withTempRepo((root) => {
        writeFile(root, "guide.md", "Intro\n");
        commitAll(root, "add guide");
        writeFile(root, "guide.md", "Intro\n\nTitle\n=======\n");
        assertScannerResult(root, 0);
        // The scanner cannot see a separator that Git leaves out, so an opening and a closing marker are enough.
        writeFile(root, "guide.md", "Intro\n<<<<<<< HEAD\n>>>>>>> branch\n");
        assertScannerResult(root, 2, /merge conflict marker in guide\.md/u);
        // Closing text above an opening marker is not a conflict.
        writeFile(root, "guide.md", "Intro\n>>>>>>> branch\n<<<<<<< HEAD\n");
        assertScannerResult(root, 0);
      });
    });

    it("does not let added content impersonate a diff header", () => {
      withTempRepo((root) => {
        writeFile(root, "conflict.txt", "safe\n");
        commitAll(root, "add fallback frame fixture");
        writeFile(
          root,
          "conflict.txt",
          [
            "safe",
            "++ b/nonexistent.env",
            "<<<<<<< HEAD",
            "left",
            "=======",
            "right",
            ">>>>>>> branch",
            "",
          ].join("\n"),
        );

        assertScannerResult(root, 2, /merge conflict marker/u);
      });
    });

    it("blocks a leading-plus token assignment and allows its placeholder control", () => {
      withTempRepo((root) => {
        writeFile(root, "leading-plus.env", "+API_KEY=your_api_key_here\n");
        commitAll(root, "add leading plus placeholder");
        writeFile(
          root,
          "leading-plus.env",
          `+API_KEY=${TEST_API_TOKEN}\n+API_KEY=your_api_key_here\n`,
        );

        assertScannerResult(root, 2, /API token/u);
      });
    });

    it("allows source assignments", () => {
      withTempRepo((root) => {
        writeFile(root, "app.py", `API_TOKEN = "${TEST_CLIENT_SECRET}"\n`);

        assertScannerResult(root, 0);
      });
    });

    it("uses the optimized token thresholds", () => {
      withTempRepo((root) => {
        writeFile(
          root,
          "tokens.txt",
          [TEST_SHORT_GITHUB_TOKEN, TEST_SHORT_NPM_TOKEN, ""].join("\n"),
        );

        assertScannerResult(root, 0);
      });
    });

    it("blocks changed suppression markers while ignoring a safe placeholder", () => {
      withTempRepo((root) => {
        writeFile(
          root,
          "tokens.env",
          [
            `SLACK_BOT_TOKEN=${TEST_DOCUMENTED_SLACK_PLACEHOLDER}`,
            `AWS_ACCESS_KEY_ID=${TEST_AWS_ACCESS_KEY} # gitleaks:allow`,
            `AWS_SECRET_ACCESS_KEY=${TEST_AWS_ACCESS_KEY} # pragma: allowlist secret`,
            "",
          ].join("\n"),
        );

        assertScannerResult(root, 2, /AWS access key/u);
      });
    });

    it("allows safe placeholders", () => {
      withTempRepo((root) => {
        writeFile(root, ".env.example", "API_KEY=your_api_key_here\n");

        assertHookAllows(root, nativeScannerEnv);
      });
    });

    it("blocks a staged-only raw token", () => {
      withTempRepo((root) => {
        writeFile(root, "settings.env", "API_KEY=your_api_key_here\n");
        commitAll(root, "add safe settings");
        writeFile(root, "settings.env", `API_KEY=${TEST_API_TOKEN}\n`);
        runGit(root, ["add", "settings.env"]);
        writeFile(root, "settings.env", "API_KEY=your_api_key_here\n");

        assertHookBlocks(root, /API token/u, nativeScannerEnv);
      });
    });

    it("blocks an unstaged private-key header", () => {
      withTempRepo((root) => {
        writeFile(root, "key.pem", "safe\n");
        commitAll(root, "add key fixture");
        writeFile(root, "key.pem", `${TEST_PRIVATE_KEY_HEADER}\nbody\n`);

        assertHookBlocks(root, /private key block/u, nativeScannerEnv);
      });
    });

    it("blocks an untracked merge-conflict triplet", () => {
      withTempRepo((root) => {
        writeFile(
          root,
          "conflict.txt",
          "<<<<<<< HEAD\nleft\n=======\nright\n>>>>>>> branch\n",
        );

        assertHookBlocks(root, /merge conflict marker/u, nativeScannerEnv);
      });
    });

    it("blocks literal credential assignments", () => {
      withTempRepo((root) => {
        writeFile(root, "config.ini", `password=${TEST_INI_PASSWORD}\n`);

        assertHookBlocks(
          root,
          /credential assignment \(password\)/u,
          nativeScannerEnv,
        );
      });
    });

    // Writes three commented credentials so the scanner must block each one.
    it("matches literal assignments followed by trailing comments", () => {
      withTempRepo((root) => {
        writeFile(
          root,
          "config.env",
          [
            `API_KEY="${TEST_CLIENT_SECRET}" # rotate quarterly`,
            `password='${TEST_INI_PASSWORD}' # rotate quarterly`,
            `AUTH_TOKEN=${TEST_CLIENT_SECRET} # rotate quarterly`,
            "",
          ].join("\n"),
        );

        assertScannerResult(root, 2, /credential assignment/u);
      });
    });

    // Writes a bare-dollar expression so the scanner leaves the user's turn unblocked.
    it("allows a bare dollar inside a double-quoted assignment", () => {
      withTempRepo((root) => {
        writeFile(root, "config.env", `API_KEY="${TEST_CLIENT_SECRET}$"\n`);

        assertScannerResult(root, 0);
      });
    });

    // Writes and commits an oversized tracked file so the scanner honors the user's byte cap.
    it("applies the byte cap to tracked worktree diffs", () => {
      withTempRepo((root) => {
        writeFile(root, "large.env", "safe=1\n");
        commitAll(root, "add capped fixture");
        writeFile(
          root,
          "large.env",
          `safe=${"x".repeat(80)}\nAPI_KEY=${TEST_CLIENT_SECRET}\n`,
        );

        assertScannerResult(root, 2, /credential assignment/u, {
          GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES: "64",
        });
      });
    });

    // Writes and stages an oversized secret, then restores the worktree so scanners measure the index blob.
    it("applies the byte cap to staged-only diffs", () => {
      withTempRepo((root) => {
        writeFile(root, "large.env", "safe=1\n");
        commitAll(root, "add staged capped fixture");
        writeFile(
          root,
          "large.env",
          `safe=${"x".repeat(80)}\nAPI_KEY=${TEST_CLIENT_SECRET}\n`,
        );
        runGit(root, ["add", "large.env"]);
        writeFile(root, "large.env", "safe=1\n");

        assertScannerResult(root, 2, /credential assignment/u, {
          GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES: "64",
        });
      });
    });

    // Writes and commits a fixture, then adds a line whose token follows a carriage return the candidate filters must cross.
    it("blocks a tracked token after a carriage return", () => {
      withTempRepo((root) => {
        writeFile(root, "notes.txt", "base\n");
        commitAll(root, "add notes");
        writeFile(
          root,
          "notes.txt",
          `base\nsafe\rkey ${TEST_AWS_ACCESS_KEY}\n`,
        );

        assertScannerResult(root, 2, /AWS access key in notes\.txt/u);
      });
    });

    // Writes and commits a fixture, then adds a private-key header that starts after a carriage return.
    it("blocks a tracked private-key header after a carriage return", () => {
      withTempRepo((root) => {
        writeFile(root, "notes.txt", "base\n");
        commitAll(root, "add notes");
        writeFile(root, "notes.txt", `base\n\r${TEST_PRIVATE_KEY_HEADER}\n`);

        assertScannerResult(root, 2, /private key block in notes\.txt/u);
      });
    });

    // Writes an untracked file where only the labelled API-token form can match, because an underscore precedes the token.
    it("blocks a labelled API token after a carriage return in an untracked file", () => {
      withTempRepo((root) => {
        writeFile(root, "new.txt", `OPENAI_KEY=\rprefix_${TEST_API_TOKEN}\n`);

        assertScannerResult(root, 2, /API token in new\.txt/u);
      });
    });

    // Writes an untracked file whose only NUL byte lies beyond the first 32 KiB, so the scanner must still call it binary.
    it("warns after checking a binary when the first NUL byte follows the first 32 KiB", () => {
      withTempRepo((root) => {
        writeFile(
          root,
          "bundle.dat",
          Buffer.concat([
            Buffer.alloc(35_000, "a"),
            Buffer.from([0]),
            Buffer.alloc(4999, "b"),
          ]),
        );

        assertScannerResult(
          root,
          0,
          /1 binary file checked for embedded secrets/u,
        );
      });
    });

    // Writes, commits and then deletes a non-UTF-8 name beside a staged clean edit; staged deduplication must not report it.
    it(
      "ignores an unstaged deletion of a non-UTF-8 tracked name",
      nonUtf8NameTestOptions(),
      () => {
        withTempRepo((root) => {
          const invalidName = Buffer.concat([
            Buffer.from(`${root}/old`),
            Buffer.from([0xff]),
            Buffer.from(".txt"),
          ]);
          writeFileSync(invalidName, "old\n");
          commitAll(root, "add non-UTF-8 name");
          writeFile(root, "README.md", "# fixture\nmore\n");
          runGit(root, ["add", "README.md"]);
          rmSync(invalidName);

          assertScannerResult(root, 0);
        });
      },
    );

    // Git can read these names as "everything except README.md" and as invalid options, and then leaves real changes out.
    it(
      "checks every staged file when names look like Git path patterns",
      {
        skip:
          process.platform === "win32" && "Windows file names cannot hold `:`",
      },
      () => {
        withTempRepo((root) => {
          for (const name of [":!README.md", ":memory:", ":(bad)x"])
            writeFile(root, name, "safe\n");
          runGit(root, ["--literal-pathspecs", "add", "--all"]);
          writeFile(root, "README.md", `${TEST_AWS_ACCESS_KEY}\n`);
          writeFile(root, ":memory:", `safe\n${TEST_SLACK_TOKEN}\n`);

          // The user's own Git setting must not make the scan fail either.
          for (const env of [{}, { GIT_GLOB_PATHSPECS: "1" }]) {
            assertScannerResult(
              root,
              2,
              /AWS access key in README\.md \(line 1\)/u,
              env,
            );
            assertScannerResult(
              root,
              2,
              /Slack token in :memory: \(line 2\)/u,
              env,
            );
          }
        });
      },
    );

    // Writes one commit, then edits that include a file nobody can open, as when root owns it.
    it(
      "checks the other files beside an unreadable one and lets the unchanged repeat end",
      {
        skip:
          (process.platform === "win32" || process.getuid?.() === 0) &&
          "needs a file that the current user cannot open",
      },
      () => {
        withTempRepo((root) => {
          for (const name of ["a.txt", "b.txt", "locked.txt"])
            writeFile(root, name, "old\n");
          writeFile(root, "scene.glb", "\0old");
          commitAll(root, "add baseline");
          for (const name of ["a.txt", "locked.txt"])
            writeFile(root, name, "new\n");
          writeFile(root, "b.txt", `${TEST_AWS_ACCESS_KEY}\n`);
          // A changed binary normally ends with a warning. Beside an unreadable file it must not block every Stop.
          writeFile(root, "scene.glb", "\0new");
          chmodSync(join(root, "locked.txt"), 0);

          // Keep the session fixed. Only a replay can end the turn with an incomplete scan once the secret is gone.
          const stop = (isReplay: boolean) =>
            runHook(root, {}, buildStopPayload("unreadable", isReplay));
          for (const isReplay of [false, true]) {
            const { status, stderr } = stop(isReplay);
            assert.equal(status, 2, String(stderr));
            assert.match(String(stderr), /AWS access key in b\.txt/u);
            assert.match(String(stderr), /could not read locked\.txt/u);
          }

          writeFile(root, "b.txt", "new\n");
          const first = stop(false);
          assert.equal(first.status, 2, String(first.stderr));
          assert.match(String(first.stderr), /could not read locked\.txt/u);
          const repeat = stop(true);
          assert.equal(repeat.status, 0, String(repeat.stderr));
          assert.match(String(repeat.stderr), /no clean scan was recorded/u);
        });
      },
    );

    // Writes three untracked files with findings so a leading-zero limit must still cap direct output at two.
    it("caps direct-mode findings when MAX_FINDINGS has a leading zero", () => {
      withTempRepo((root) => {
        for (const name of ["a.txt", "b.txt", "c.txt"])
          writeFile(root, name, `key ${TEST_AWS_ACCESS_KEY}\n`);

        assertScannerResult(
          root,
          2,
          /1 additional finding\(s\) hidden by output cap/u,
          { GOAT_FLOW_POST_TURN_SAFETY_MAX_FINDINGS: "02" },
        );
      });
    });
  });

  describe("scan budget", () => {
    it("stops opening tracked files when the first probe exhausts the budget", () => {
      withTempRepo((root) => {
        const files = ["first.txt", "second.txt"];
        for (const file of files) writeFile(root, file, "old\n");
        commitAll(root, "add baseline");
        for (const file of files) writeFile(root, file, "new\n");

        const { result, probes } = runWithGitClock(root, "expire-during-probe");
        assert.equal(result.status, 2, String(result.stderr));
        assert.match(
          String(result.stderr),
          /scan incomplete.*budget 60s exceeded/u,
        );
        assert.deepEqual(probes, ["first.txt"]);
      });
    });

    it("gives every Git call the remaining time across both staged index passes", () => {
      withTempRepo((root) => {
        makeBinaryBatches(root);
        const { result, trace } = runWithGitClock(root);
        assert.equal(result.status, 0, String(result.stderr));
        assert.match(String(result.stderr), /65 binary files checked/u);
        assert.deepEqual(
          trace.filter((call) => call.paths).map((call) => call.paths),
          [64, 1, 64, 1],
        );
        for (const name of ["rev-parse", "untracked", "numstat", "cat-file"]) {
          assert.ok(
            trace.some((call) => call.name === name),
            name,
          );
        }
        for (const call of trace) {
          assert.equal(call.timeout, 60000 - call.now, call.name);
        }
      });
    });

    it("starts no scanner Git command at zero budget and reports unknown coverage", () => {
      withTempRepo((root) => {
        writeFile(root, "pending.txt", "pending");
        const { result, trace } = runWithGitClock(root, "", 0);
        assert.equal(result.status, 2);
        assert.deepEqual(trace, []);
        assert.match(
          String(result.stderr),
          /scan incomplete.*budget 0s exceeded/u,
        );
        assert.doesNotMatch(String(result.stderr), /file\(s\) unscanned/u);
      });
    });

    it("completes normally under a generous budget", () => {
      withTempRepo((root) => {
        writeFile(root, "settings.env", "API_KEY=your_api_key_here\n");

        assertHookAllows(root, {
          GOAT_FLOW_POST_TURN_SAFETY_MAX_SECONDS: "600",
        });
      });
    });
  });

  it("the installed mirror matches the workflow hook source", () => {
    assert.equal(
      readFileSync(
        join(hookTreeRoot("installed"), basename(HOOK_PATH)),
        "utf8",
      ),
      readFileSync(HOOK_PATH, "utf8"),
    );
  });
});
