/**
 * Real-Git regressions for limited binary checks, including unstable or unreadable files.
 *
 * Most cases stop the same fixture session more than once, the way an agent retries after a blocked Stop.
 * A secret must block every replay, and each invocation must check the current bytes again.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { resolveExecutable } from "../helpers/restricted-consumer-env.js";
import {
  TEST_API_TOKEN,
  TEST_CLIENT_SECRET,
  TEST_GITHUB_TOKEN,
  TEST_PRIVATE_KEY_HEADER,
  TEST_RSA_PRIVATE_KEY_HEADER,
  buildStopPayload,
  commitAll,
  runGit,
  runHook,
  runWithGitClock,
  makeBinaryBatches,
  withCommandShim,
  withScannerFileFault,
  withTempRepo,
  writeFile,
} from "./post-turn-safety-hook.helpers.js";

// A minimal GLB header: its NUL bytes make Git and the scanner treat the file as binary.
const BINARY_GLB_HEADER = Buffer.from([103, 108, 84, 70, 2, 0, 0, 0]);
// Text shaped like OpenSSH key data: base64 with upper-case letters, lower-case letters and digits that begins the way an encoded OpenSSH key does.
const TEST_PRIVATE_KEY_DATA =
  "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAAB".repeat(2);
// The same shape with the two letters every PEM-encoded key begins with, and with a letter a PGP key begins with.
const TEST_PEM_KEY_DATA =
  "MIIEtestKeyData0123456789ABCDEFGHIJKLMNOPabcdefghijklmnop";
const TEST_PGP_KEY_DATA =
  "lQOYtestKeyData0123456789ABCDEFGHIJKLMNOPabcdefghijklmnop";
// A PGP private-key header, joined from parts so this file never holds the literal marker.
const TEST_PGP_PRIVATE_KEY_HEADER = [
  "-----BEGIN",
  "PGP PRIVATE KEY BLOCK-----",
].join(" ");
// A key the way JSON credential files store it: header, data and footer on one line, joined by escaped newlines.
const ONE_LINE_KEY_JSON = `{"private_key": "${TEST_PRIVATE_KEY_HEADER}\\n${TEST_PRIVATE_KEY_DATA}\\n${TEST_PRIVATE_KEY_HEADER.replace("BEGIN", "END")}\\n"}\n`;
// A whole unresolved merge conflict, the text a commit would publish if the user staged the file too early.
const CONFLICT_TEXT =
  "<<<<<<< HEAD\nMODE=left\n=======\nMODE=right\n>>>>>>> branch\n";
// A literal password only the config-line check recognizes. The binary check looks for token shapes and misses it.
const PASSWORD_LINE = `DB_PASSWORD=${TEST_CLIENT_SECRET}\n`;
// The first bytes of a Linux program. The scanner treats a file that starts with a program signature as a compiled program.
const PROGRAM_START = "\x7fELF\x02\x01\x01\0";

/**
 * Build the first bytes of a Windows program: "MZ", then the position of the "PE" signature stored at byte 60.
 *
 * @returns 68 bytes that the scanner reads as the start of a Windows program
 */
function windowsProgramStart(): Buffer {
  const start = Buffer.alloc(68);
  start.write("MZ", 0, "latin1");
  start.writeUInt32LE(64, 60);
  start.write("PE", 64, "latin1");
  return start;
}

/**
 * Run one Stop for the shared fixture session, as if the agent ended its turn.
 *
 * @param root - fixture repository the agent worked in
 * @param isReplay - true means the provider is retrying after the previous Stop blocked
 * @param env - extra hook environment; empty runs the default scanner
 * @returns hook process result; status 2 means the turn stays blocked
 */
function runStop(
  root: string,
  isReplay: boolean,
  env: Record<string, string> = {},
) {
  return runHook(root, env, buildStopPayload("binary-secret", isReplay));
}

/**
 * Check for both saved and temporary Stop state. A blocked binary check must leave neither behind.
 *
 * @param root - fixture repository whose scratchpad holds the records
 * @returns matching file names, or an empty list when the scratchpad is absent or contains no replay state
 */
function replayRecords(root: string) {
  const directory = join(root, ".goat-flow/scratchpad");
  return existsSync(directory)
    ? readdirSync(directory).filter((name) =>
        name.startsWith("post-turn-safety-reentry-v1-"),
      )
    : [];
}

/** Why Git prints no text diff for a staged text file: a `-diff` attribute, or a binary copy in the last commit. */
type HiddenBaseline = "attribute" | "binary-head";

/**
 * Commit a baseline that makes Git hide the diff of `settings.env`, then stage text over it and leave a binary working copy.
 *
 * Writes files, commits and stages inside the fixture repository.
 *
 * @param root - fixture repository the agent worked in
 * @param baseline - which of the two reasons Git has for hiding the staged text
 * @param staged - text a commit would publish
 * @param committed - earlier text for the `attribute` baseline; a binary baseline has no earlier lines and ignores it
 */
function stageHiddenText(
  root: string,
  baseline: HiddenBaseline,
  staged: string,
  committed = "MODE=local\n",
): void {
  // A `-diff` attribute makes Git report even a text file as binary.
  if (baseline === "attribute")
    writeFile(root, ".gitattributes", "settings.env -diff\n");
  // The committed baseline is either a real binary or text that the attribute makes Git treat as binary.
  writeFile(
    root,
    "settings.env",
    baseline === "binary-head" ? BINARY_GLB_HEADER : committed,
  );
  commitAll(root, "add binary admission baseline");
  restageHiddenText(root, staged);
}

/**
 * Stage new text for `settings.env` and put a different binary back as the working copy, so only the index holds the text.
 *
 * @param root - fixture repository prepared by `stageHiddenText`
 * @param staged - text a commit would publish
 */
function restageHiddenText(root: string, staged: string | Buffer): void {
  writeFile(root, "settings.env", staged);
  runGit(root, ["add", "settings.env"]);
  writeFile(
    root,
    "settings.env",
    Buffer.concat([BINARY_GLB_HEADER, Buffer.from([1])]),
  );
}

/**
 * Prove a hidden staged hazard blocks the first Stop and every retry, because a commit would publish it.
 *
 * @param root - fixture repository whose index holds the hazard
 * @param finding - message naming the hazard and its file
 */
function assertBlocksEveryStop(root: string, finding: RegExp): void {
  for (const isReplay of [false, true, true]) {
    const result = runStop(root, isReplay);
    assert.equal(result.status, 2, result.stderr);
    assert.match(String(result.stderr), finding);
  }
  assert.deepEqual(replayRecords(root), []);
}

/**
 * Prove Stop ends the turn with only the limited-coverage warning.
 *
 * @param root - fixture repository expected to hold no added hazard
 */
function assertWarnsOnly(root: string): void {
  const result = runStop(root, false);
  assert.equal(result.status, 0, result.stderr);
  assert.match(String(result.stderr), /Full text coverage unavailable/u);
}

const GENERATED_RECOVERY_MODULE_URL = pathToFileURL(
  join(process.cwd(), "workflow/hooks/post-turn/recovery.mjs"),
).href;

/** Resolve the host-specific private staging root inside an isolated temporary directory. */
function expectedPrivateStagingRoot(scratchRoot: string): string {
  const uid = process.getuid?.();
  // Platforms without a numeric user ID share the unsuffixed staging folder name.
  const folderName =
    uid === undefined
      ? "goat-flow-post-turn-staged-v1"
      : `goat-flow-post-turn-staged-v1-${String(uid)}`;
  return join(scratchRoot, folderName);
}

/**
 * Age a staged-copy directory and its owner metadata timestamps back by two hours.
 *
 * Writes the backdated `owner.json` marker and updates file and directory timestamps on disk.
 */
function ageOwnedStagedCopy(copyDir: string, agedTimestamp: Date): void {
  const ownerPath = join(copyDir, "owner.json");
  const marker = JSON.parse(readFileSync(ownerPath, "utf8")) as {
    schema: string;
    pid: number;
    createdAt: number;
    ownerUid: number | null;
  };
  marker.createdAt = agedTimestamp.getTime();
  writeFileSync(ownerPath, `${JSON.stringify(marker)}\n`, { mode: 0o600 });
  utimesSync(ownerPath, agedTimestamp, agedTimestamp);
  const blobPath = join(copyDir, "blob");
  // An interruption can leave just the owner record. Age the staged bytes only if the worker wrote them.
  if (existsSync(blobPath)) {
    utimesSync(blobPath, agedTimestamp, agedTimestamp);
  }
  utimesSync(copyDir, agedTimestamp, agedTimestamp);
}

/**
 * Create an owned staged-copy control fixture inside the private staging root.
 *
 * Creates the control directory, writes `owner.json`, `blob`, and any extra sibling file on disk, and sets their timestamps.
 */
function seedOwnedControlCopy(
  stagingRoot: string,
  name: string,
  ownerPid: number,
  agedTimestamp: Date,
  extraFileName?: string,
): string {
  const copyDir = join(stagingRoot, name);
  mkdirSync(copyDir, { mode: 0o700 });
  const ownerPath = join(copyDir, "owner.json");
  const blobPath = join(copyDir, "blob");
  // A null owner ID reproduces the marker on hosts without a numeric user ID.
  const ownerUid = process.getuid?.() ?? null;
  writeFileSync(
    ownerPath,
    `${JSON.stringify({
      schema: "goat-flow.staged-blob-copy.v1",
      pid: ownerPid,
      createdAt: agedTimestamp.getTime(),
      ownerUid,
    })}\n`,
    { mode: 0o600 },
  );
  writeFileSync(blobPath, "control staged copy\n", { mode: 0o600 });
  utimesSync(ownerPath, agedTimestamp, agedTimestamp);
  utimesSync(blobPath, agedTimestamp, agedTimestamp);
  // An unexpected sibling file must prevent cleanup from treating the entire folder as disposable.
  if (extraFileName !== undefined) {
    const extraPath = join(copyDir, extraFileName);
    writeFileSync(extraPath, "unexpected sibling file\n");
    utimesSync(extraPath, agedTimestamp, agedTimestamp);
  }
  utimesSync(copyDir, agedTimestamp, agedTimestamp);
  return copyDir;
}

describe("binary coverage gaps cannot release secrets", () => {
  // Each row is a file an agent might leave behind that Git calls binary but still holds a detectable secret.
  // A private-key header alone counts, as in a text file, unless the file is a compiled program; a program needs key data too.
  for (const [name, path, content, blockedFinding] of [
    [
      "NUL beside a token",
      "settings.env",
      `API_KEY=${TEST_API_TOKEN}\0\n`,
      "API token",
    ],
    [
      "NUL beyond the binary probe",
      "settings.env",
      `API_KEY=${TEST_API_TOKEN}\n${"a".repeat(40_000)}\0`,
      "API token",
    ],
    [
      "source token beside NUL",
      "src/app.ts",
      `const key = "${TEST_API_TOKEN}";\0\n`,
      "API token",
    ],
    [
      "private key with key data beside NUL",
      "asset.bin",
      `${TEST_PRIVATE_KEY_HEADER}\n${"b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAAB".repeat(2)}\n\0`,
      "private key block",
    ],
    [
      "token beyond the digest chunk",
      "asset.bin",
      `\0${"a".repeat(1_048_560)}\n${TEST_API_TOKEN}\n`,
      "API token",
    ],
    [
      "label far before a token glued to a word character",
      "asset.bin",
      `\0API_KEY=${"a".repeat(3 * 1_048_576)}Z${TEST_API_TOKEN}\n`,
      "API token",
    ],
    [
      "placeholder token before a real one",
      "asset.bin",
      `\0sk-${"x".repeat(40)} ${TEST_API_TOKEN}\n`,
      "API token",
    ],
    [
      "UTF-16LE token",
      "notes.bin",
      Buffer.from(`API_KEY=${TEST_API_TOKEN}\n`, "utf16le"),
      "API token",
    ],
    [
      "UTF-16BE token",
      "notes.bin",
      Buffer.from(`\0API_KEY=${TEST_API_TOKEN}\n`, "utf16le").swap16(),
      "API token",
    ],
    [
      "one-line private key in JSON beside NUL",
      "asset.bin",
      `\0${ONE_LINE_KEY_JSON}`,
      "private key block",
    ],
    [
      "one-line private key in UTF-16LE JSON",
      "key.json",
      Buffer.from(ONE_LINE_KEY_JSON, "utf16le"),
      "private key block",
    ],
    [
      "one-line private key in UTF-16BE JSON",
      "key.json",
      Buffer.from(ONE_LINE_KEY_JSON, "utf16le").swap16(),
      "private key block",
    ],
    [
      "a private-key header with no key data beside NUL",
      "asset.bin",
      `\0${TEST_PRIVATE_KEY_HEADER}\nthe key itself was removed from this export\n`,
      "private key block",
    ],
    [
      "a private-key header alone in UTF-16LE text",
      "notes.txt",
      Buffer.from(
        `Paste the key under ${TEST_PRIVATE_KEY_HEADER} and save.\n`,
        "utf16le",
      ),
      "private key block",
    ],
    [
      "private key lines behind log timestamps in UTF-16LE",
      "signer.log",
      Buffer.from(
        [TEST_PRIVATE_KEY_HEADER, TEST_PRIVATE_KEY_DATA, TEST_PRIVATE_KEY_DATA]
          .map(
            (line, index) => `2026-01-02T03:04:0${index}.000000000Z ${line}\n`,
          )
          .join(""),
        "utf16le",
      ),
      "private key block",
    ],
    [
      "a private-key header in a file that only starts like a Windows program",
      "notes.bin",
      Buffer.concat([
        Buffer.from("MZ", "latin1"),
        Buffer.alloc(70),
        Buffer.from(`${TEST_PRIVATE_KEY_HEADER}\n`, "latin1"),
      ]),
      "private key block",
    ],
    [
      "OpenSSH private key lines built into a program",
      "signer",
      `${PROGRAM_START}${TEST_PRIVATE_KEY_HEADER}\n${TEST_PRIVATE_KEY_DATA}\n${TEST_PRIVATE_KEY_DATA}\n\0`,
      "private key block",
    ],
    [
      "PEM private key lines built into a program",
      "signer",
      `${PROGRAM_START}${TEST_RSA_PRIVATE_KEY_HEADER}\n${TEST_PEM_KEY_DATA}\n${TEST_PEM_KEY_DATA}\n\0`,
      "private key block",
    ],
    [
      "PGP private key lines built into a program",
      "signer",
      `${PROGRAM_START}${TEST_PGP_PRIVATE_KEY_HEADER}\n${TEST_PGP_KEY_DATA}\n${TEST_PGP_KEY_DATA}\n\0`,
      "private key block",
    ],
    [
      "an encrypted private key built into a program",
      "signer",
      `${PROGRAM_START}${TEST_RSA_PRIVATE_KEY_HEADER}\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-256-CBC,0123456789ABCDEF0123456789ABCDEF\n\0`,
      "private key block",
    ],
    [
      "one-line private key in JSON built into a program",
      "signer",
      `${PROGRAM_START}${ONE_LINE_KEY_JSON}`,
      "private key block",
    ],
    [
      "one-line private key after bare header text on the same line of a program",
      "signer",
      `${PROGRAM_START}{"note": "${TEST_PRIVATE_KEY_HEADER} marks the start of a key", ${ONE_LINE_KEY_JSON.slice(1)}`,
      "private key block",
    ],
    [
      "quoted private key lines embedded in a program",
      "signer",
      `${PROGRAM_START}${[TEST_RSA_PRIVATE_KEY_HEADER, TEST_PEM_KEY_DATA, TEST_PEM_KEY_DATA].map((line) => `  "${line}\\n" +\n`).join("")}\0`,
      "private key block",
    ],
    [
      "one-line private key with PowerShell line breaks embedded in a program",
      "signer",
      `${PROGRAM_START}$pem = "${TEST_RSA_PRIVATE_KEY_HEADER}\`n${TEST_PEM_KEY_DATA}\`n"\n\0`,
      "private key block",
    ],
    [
      "PGP private key lines after three comment lines in a program",
      "signer",
      `${PROGRAM_START}${TEST_PGP_PRIVATE_KEY_HEADER}\n${["Comment: 7A7B 2C3D 4E5F 6A7B 8C9D", "Comment: Build Signing <build@example.invalid>", "Comment: Release Signing <release@example.invalid>"].join("\n")}\n\n${TEST_PGP_KEY_DATA}\n\0`,
      "private key block",
    ],
  ] as const) {
    it(`blocks ${name} on every Stop`, () => {
      withTempRepo((root) => {
        writeFile(root, path, content);
        // The first Stop and both retries must block; a release would show up on a retry.
        for (const isReplay of [false, true, true]) {
          const result = runStop(root, isReplay);
          assert.equal(result.status, 2, result.stderr);
          assert.match(
            String(result.stderr),
            new RegExp(`blocked ${blockedFinding}`, "u"),
          );
          assert.doesNotMatch(String(result.stderr), /ending repeated Stop/u);
        }
        assert.deepEqual(replayRecords(root), []);
      });
    });
  }

  // The worktree copy looks binary, but the staged copy the user would commit holds the token.
  for (const baseline of ["attribute", "binary-head"] as const) {
    for (const [name, staged, finding] of [
      [
        "an API token",
        `API_KEY=${TEST_API_TOKEN}\n`,
        /blocked API token in settings\.env/u,
      ],
      [
        "a merge conflict",
        CONFLICT_TEXT,
        /blocked merge conflict marker in settings\.env/u,
      ],
      [
        "a merge conflict with Windows line endings",
        CONFLICT_TEXT.replaceAll("\n", "\r\n"),
        /blocked merge conflict marker in settings\.env/u,
      ],
      [
        "a merge conflict whose last line has no line break",
        CONFLICT_TEXT.trimEnd(),
        /blocked merge conflict marker in settings\.env/u,
      ],
      [
        "a merge conflict longer than one read block",
        CONFLICT_TEXT.replace("MODE=left\n", "MODE=left\n".repeat(150_000)),
        /blocked merge conflict marker in settings\.env/u,
      ],
      [
        "a literal password",
        PASSWORD_LINE,
        /blocked credential assignment \(DB_PASSWORD\) in settings\.env/u,
      ],
    ] as const) {
      it(`blocks ${name} staged behind ${baseline} and a binary worktree`, () => {
        withTempRepo((root) => {
          stageHiddenText(root, baseline, staged);
          assertBlocksEveryStop(root, finding);

          // The user fixes only the staged text. The working copy stays binary, so the limited-coverage warning remains.
          restageHiddenText(root, "MODE=fixed\n");
          assertWarnsOnly(root);
        });
      });
    }

    it(`reports no conflict when ${baseline} text stages only the opening marker`, () => {
      withTempRepo((root) => {
        stageHiddenText(root, baseline, "<<<<<<< HEAD\nMODE=left\n=======\n");
        // The closing marker exists only on disk. Neither copy holds a whole conflict.
        writeFile(root, "settings.env", "\0\nMODE=right\n>>>>>>> branch\n");
        assertWarnsOnly(root);
      });
    });

    it(`names a conflict staged behind ${baseline} once when the disk copy repeats or loses it`, () => {
      withTempRepo((root) => {
        stageHiddenText(root, baseline, CONFLICT_TEXT);
        writeFile(root, "settings.env", `\0\n${CONFLICT_TEXT}`);
        const repeated = runStop(root, false);
        assert.equal(repeated.status, 2, repeated.stderr);
        assert.equal(
          String(repeated.stderr).match(/blocked merge conflict marker/gu)
            ?.length,
          1,
          String(repeated.stderr),
        );

        // A missing working copy already blocks. The staged conflict must still be named.
        rmSync(join(root, "settings.env"));
        assertBlocksEveryStop(
          root,
          /blocked merge conflict marker in settings\.env/u,
        );
      });
    });
  }

  it("ignores committed hazards when only an unrelated hidden line is staged", () => {
    withTempRepo((root) => {
      // The padding pushes the committed text past the size of the scanner's binary probe.
      const committed = `${CONFLICT_TEXT}${PASSWORD_LINE}${"MODE=old\n".repeat(20_000)}`;
      stageHiddenText(root, "attribute", `${committed}MODE=new\n`, committed);
      assertWarnsOnly(root);

      // The same file still blocks once the user adds a new password.
      restageHiddenText(
        root,
        `${committed}${PASSWORD_LINE.replace("DB_", "CACHE_")}`,
      );
      assertBlocksEveryStop(
        root,
        /blocked credential assignment \(CACHE_PASSWORD\) in settings\.env/u,
      );
    });
  });

  // Each Git call the hidden-text check depends on fails in turn. A failure must never end in "No action required".
  for (const [failure, failingArguments] of [
    ["find the committed copy", () => ["diff", "--raw"]],
    [
      "read the committed copy",
      (root: string) => [
        "cat-file",
        runGit(root, ["rev-parse", "HEAD:settings.env"]),
      ],
    ],
    ["print the added lines", () => ["diff", "--text"]],
  ] as const) {
    it(`blocks clean hidden text when Git cannot ${failure}`, () => {
      withTempRepo((root) => {
        stageHiddenText(root, "attribute", "MODE=new\n");
        withCommandShim(
          resolveExecutable("git"),
          { when: { includes: [...failingArguments(root)] }, status: 2 },
          (env) => {
            const result = runStop(root, false, env);
            assert.equal(result.status, 2, result.stderr);
            assert.match(String(result.stderr), /Git .* failed/u);
            assert.doesNotMatch(String(result.stderr), /No action required/u);
          },
        );
        assertWarnsOnly(root);
      });
    });
  }

  it("does not blame a hidden file for committed text in a file its name matches as a pattern", () => {
    withTempRepo((root) => {
      writeFile(root, ".gitattributes", "*.env -diff\n");
      writeFile(root, "s1.env", PASSWORD_LINE);
      writeFile(root, "s[1].env", BINARY_GLB_HEADER);
      commitAll(root, "add neighbouring names");
      writeFile(root, "s[1].env", "MODE=clean\n");
      runGit(root, ["--literal-pathspecs", "add", "s[1].env"]);
      writeFile(root, "s[1].env", Buffer.from("\0changed"));
      assertWarnsOnly(root);
    });
  });

  it("compares with the committed text when a file name looks like a Git revision", () => {
    withTempRepo((root) => {
      // Git can read a name ending in `-g<commit id>` as that commit instead of as a file.
      const path = `settings.env.v1-g${runGit(root, ["rev-parse", "--short", "HEAD"])}`;
      writeFile(root, ".gitattributes", "settings.env.* -diff\n");
      writeFile(root, path, PASSWORD_LINE);
      commitAll(root, "add revision-like name");
      writeFile(root, path, `${PASSWORD_LINE}MODE=new\n`);
      runGit(root, ["add", path]);
      writeFile(root, path, BINARY_GLB_HEADER);
      assertWarnsOnly(root);
    });
  });

  it("checks staged text over a committed binary in a SHA-256 repository", () => {
    withTempRepo((root) => {
      // Git compares the text with an empty tree, whose ID depends on the repository's hash.
      rmSync(join(root, ".git"), { recursive: true });
      runGit(root, ["init", "-q", "--object-format=sha256"]);
      stageHiddenText(root, "binary-head", CONFLICT_TEXT);
      assertBlocksEveryStop(
        root,
        /blocked merge conflict marker in settings\.env/u,
      );
      restageHiddenText(root, "MODE=fixed\n");
      assertWarnsOnly(root);
    });
  });

  // The test writes a binary file, stages it and replaces or removes the working copy.
  // Only the staged copy contains the marker that must still block Stop.
  it("checks staged content when the working copy becomes text or disappears", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "scene.glb",
        Buffer.concat([
          BINARY_GLB_HEADER,
          Buffer.from(`\nAPI_KEY=${TEST_API_TOKEN}\n`),
        ]),
      );
      runGit(root, ["add", "scene.glb"]);
      writeFile(root, "scene.glb", "replacement text\n");
      const replaced = runStop(root, false);
      assert.equal(replaced.status, 2, replaced.stderr);
      assert.match(String(replaced.stderr), /blocked API token/u);
      rmSync(join(root, "scene.glb"));
      const removed = runStop(root, true);
      assert.equal(removed.status, 2, removed.stderr);
      assert.match(String(removed.stderr), /blocked API token/u);
    });
  });

  it("explains how to recover a missing working copy of a staged binary", () => {
    withTempRepo((root) => {
      writeFile(root, "scene.glb", BINARY_GLB_HEADER);
      runGit(root, ["add", "scene.glb"]);
      rmSync(join(root, "scene.glb"));
      const result = runStop(root, false);
      assert.equal(result.status, 2, result.stderr);
      assert.match(
        String(result.stderr),
        /scene\.glb: The working copy is missing.*Restore the file/u,
      );
      assert.deepEqual(replayRecords(root), []);
      writeFile(root, "scene.glb", BINARY_GLB_HEADER);
      assert.equal(runStop(root, true).status, 0);
    });
  });

  it("blocks forced-binary text even after a successful binary check", () => {
    withTempRepo((root) => {
      writeFile(root, ".gitattributes", "settings.env -diff\n");
      writeFile(root, "settings.env", "MODE=baseline\n");
      commitAll(root, "add forced binary baseline");
      writeFile(root, "settings.env", BINARY_GLB_HEADER);
      assert.equal(runStop(root, false).status, 0);
      assert.deepEqual(replayRecords(root), []);

      // The agent turns the file back into text: Git still calls it binary, but it has no NUL byte to identify it.
      writeFile(root, "settings.env", "MODE=changed\n");
      const unavailable = runStop(root, true);
      assert.equal(unavailable.status, 2, unavailable.stderr);
      assert.match(
        String(unavailable.stderr),
        /binary check could not finish for the working copy.*Git diff attributes/u,
      );
      assert.doesNotMatch(
        String(unavailable.stderr),
        /repeated-Stop state unavailable/u,
      );
      assert.deepEqual(replayRecords(root), []);

      writeFile(root, "settings.env", BINARY_GLB_HEADER);
      assert.equal(runStop(root, true).status, 0);
    });
  });

  // The fixture writes both old Windows staging paths as files. Stop must still read the index without using either path.
  it(
    "checks staged bytes on Windows without a temporary copy",
    { skip: process.platform !== "win32" },
    () => {
      withTempRepo((root) => {
        const scratch = mkdtempSync(join(tmpdir(), "goat-flow-staged-pipe-"));
        try {
          const env = { TMP: scratch, TEMP: scratch };
          const primary = expectedPrivateStagingRoot(scratch);
          writeFile(root, "scene.glb", BINARY_GLB_HEADER);
          runGit(root, ["add", "scene.glb"]);
          const clean = runStop(root, false, env);
          assert.equal(clean.status, 0, clean.stderr);
          assert.equal(existsSync(primary), false);
          assert.equal(existsSync(primary + "-fallback"), false);

          // Only the index contains the marker. Blocking both old locations must not turn the finding into a read error.
          writeFileSync(primary, "leave alone");
          writeFileSync(primary + "-fallback", "leave alone");
          writeFile(
            root,
            "scene.glb",
            Buffer.concat([
              BINARY_GLB_HEADER,
              Buffer.from(`\nAPI_KEY=${TEST_API_TOKEN}\n`),
            ]),
          );
          runGit(root, ["add", "scene.glb"]);
          writeFile(root, "scene.glb", BINARY_GLB_HEADER);
          const blocked = runStop(root, false, env);
          assert.equal(blocked.status, 2, blocked.stderr);
          assert.match(String(blocked.stderr), /blocked API token/u);
          assert.equal(readFileSync(primary, "utf8"), "leave alone");
          assert.equal(
            readFileSync(primary + "-fallback", "utf8"),
            "leave alone",
          );
        } finally {
          rmSync(scratch, { recursive: true, force: true });
        }
      });
    },
  );

  // The child writes partial output and exits with an error. An empty set of findings must not release the turn.
  it(
    "blocks when Git stops partway through a staged Windows pipe",
    { skip: process.platform !== "win32" },
    () => {
      withTempRepo((root) => {
        writeFile(root, "scene.glb", BINARY_GLB_HEADER);
        runGit(root, ["add", "scene.glb"]);
        writeFile(
          root,
          "partial.mjs",
          `
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const spawn = cp.spawn;
cp.spawn = (command, args, options) => command === "git" && args[0] === "cat-file"
  ? spawn(process.execPath, ["-e", "process.stdout.write('partial'); process.exitCode = 2"], options)
  : spawn(command, args, options);
syncBuiltinESMExports();
`,
        );
        const result = runStop(root, false, {
          NODE_OPTIONS: "--import=./partial.mjs",
        });
        assert.equal(result.status, 2, result.stderr);
        assert.match(
          String(result.stderr),
          /binary check could not finish for the staged copy/u,
        );
      });
    },
  );

  // The child writes to the working file while Git reads its staged bytes, after the first read has finished.
  it("blocks a working file changed while the staged copy is read", () => {
    withTempRepo((root) => {
      writeFile(root, "scene.glb", BINARY_GLB_HEADER);
      runGit(root, ["add", "scene.glb"]);
      writeFile(
        root,
        "during-stage.mjs",
        `import cp from "node:child_process";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const method = process.platform === "win32" ? "spawn" : "spawnSync";
const spawn = cp[method];
cp[method] = (command, args, options) => {
  if (command === "git" && args[0] === "cat-file") appendFileSync("scene.glb", "changed");
  return spawn(command, args, options);
};
syncBuiltinESMExports();
`,
      );
      const result = runStop(root, false, {
        NODE_OPTIONS: [process.env.NODE_OPTIONS, "--import=./during-stage.mjs"]
          .filter(Boolean)
          .join(" "),
      });
      assert.ok(
        statSync(join(root, "scene.glb")).size > BINARY_GLB_HEADER.length,
      );
      assert.equal(result.status, 2, result.stderr);
      assert.match(
        String(result.stderr),
        /scene\.glb.*Retry when it is stable and readable/u,
      );
      assert.doesNotMatch(String(result.stderr), /No action required/u);
      assert.equal(runStop(root, true).status, 0);
    });
  });

  // Each fault changes the file while it is read but keeps its bytes and size, so only the file identity reveals it.
  for (const operation of [
    "replace-during-digest",
    "touch-during-digest",
  ] as const) {
    it(`rejects ${operation} even when the size and bytes stay unchanged`, () => {
      withTempRepo((root) => {
        writeFile(root, "settings.env", BINARY_GLB_HEADER);
        assert.equal(runStop(root, false).status, 0);
        withScannerFileFault(operation, (environment) => {
          const result = runStop(root, true, environment);
          assert.equal(result.status, 2, result.stderr);
          assert.match(String(result.stderr), /binary check could not finish/u);
          assert.deepEqual(replayRecords(root), []);
        });
      });
    });
  }
});

/**
 * Build a binary just over the scanner's 256 MiB Git output cap: a GLB header with NUL bytes, then one long run with no line break.
 *
 * @param tail - text after the run; empty means the asset holds no secret
 * @returns asset bytes larger than 256 MiB
 */
function largeBinary(tail: string): Buffer {
  return Buffer.concat([
    BINARY_GLB_HEADER,
    Buffer.alloc(257 * 1_048_576, 0x61),
    Buffer.from(tail),
  ]);
}

describe("large binary gaps are scanned, not stuck", () => {
  it("warns immediately for a checked staged binary over 256 MiB", () => {
    withTempRepo((root) => {
      // The user staged a large asset, such as an exported 3D scene, with nothing secret inside.
      writeFile(root, "scene.glb", largeBinary(""));
      runGit(root, ["add", "scene.glb"]);
      assert.equal(runStop(root, false).status, 0);
      // A retry must also finish with a warning.
      const retry = runStop(root, true);
      assert.equal(retry.status, 0, retry.stderr);
      assert.match(String(retry.stderr), /Full text coverage unavailable/u);
    });
  });

  it("checks small staged text that replaces a committed binary over 256 MiB", () => {
    withTempRepo((root) => {
      writeFile(root, "settings.env", largeBinary(""));
      commitAll(root, "add large binary baseline");
      // Printing the old binary would pass Git's output limit and block text that is clean.
      restageHiddenText(root, "MODE=clean\n");
      assertWarnsOnly(root);
      restageHiddenText(root, CONFLICT_TEXT);
      const blocked = runStop(root, true);
      assert.equal(blocked.status, 2, blocked.stderr);
      assert.match(
        String(blocked.stderr),
        /blocked merge conflict marker in settings\.env/u,
      );
    });
  });

  for (const fault of ["expire-index-1", "expire-index-3"]) {
    it(`stops between batches at ${fault} without crediting binary checks`, () => {
      withTempRepo((root) => {
        makeBinaryBatches(root);
        const { result, trace } = runWithGitClock(root, fault);
        assert.equal(result.status, 2);
        assert.match(String(result.stderr), /budget 60s exceeded/u);
        assert.equal(trace.at(-1)?.name, fault.slice("expire-".length));
        assert.doesNotMatch(String(result.stderr), /No action required/u);
      });
    });
  }

  it("requires a retry when the staged binary changes between index passes", () => {
    withTempRepo((root) => {
      writeFile(root, "scene.glb", BINARY_GLB_HEADER);
      runGit(root, ["add", "scene.glb"]);
      writeFile(root, "scene.glb", Buffer.from("\0new"));
      const { result } = runWithGitClock(root, "restage");
      assert.equal(result.status, 2);
      assert.match(
        String(result.stderr),
        /scene\.glb.*Retry when it is stable/u,
      );
      assert.equal(runStop(root, true).status, 0);
    });
  });

  it("blocks a working-only marker while the staged binary stays clean", () => {
    withTempRepo((root) => {
      writeFile(root, "scene.glb", BINARY_GLB_HEADER);
      runGit(root, ["add", "scene.glb"]);
      const working = Buffer.from(`\0\n${TEST_API_TOKEN}\n`);
      writeFile(root, "scene.glb", working);
      const result = runStop(root, false);
      assert.equal(result.status, 2);
      assert.match(String(result.stderr), /blocked API token/u);
    });
  });

  it("blocks a token at the end of a staged binary over 256 MiB on every Stop", () => {
    withTempRepo((root) => {
      writeFile(root, "scene.glb", largeBinary(`\n${TEST_API_TOKEN}\n`));
      runGit(root, ["add", "scene.glb"]);
      // The worktree copy is clean, so only a full scan of the staged copy can find the token.
      writeFile(root, "scene.glb", largeBinary(""));
      // The first Stop and both retries must block, because a commit would publish the staged token.
      for (const isReplay of [false, true, true]) {
        const result = runStop(root, isReplay);
        assert.equal(result.status, 2, result.stderr);
        assert.match(String(result.stderr), /blocked API token/u);
      }
      assert.deepEqual(replayRecords(root), []);
    });
  });

  it("releases a program that only contains key-header text", () => {
    withTempRepo((root) => {
      // Like ssh or a TLS library: the header string sits in a string table, followed by text and an uppercase hex constant, not key data.
      writeFile(
        root,
        "ssh-tool",
        `${PROGRAM_START}${TEST_PRIVATE_KEY_HEADER}\0usage: ssh-tool [options] destination\0${"9292758453063D803DD603D5E777D788".repeat(2)}\n`,
      );
      const first = runStop(root, false);
      assert.equal(first.status, 0, first.stderr);
      assert.doesNotMatch(String(first.stderr), /blocked private key block/u);
      assert.equal(runStop(root, true).status, 0);
    });
  });

  it("releases a program whose key-header text is followed by prose on the same line", () => {
    withTempRepo((root) => {
      // Like an error message in a program: the header is quoted mid-sentence, and no key data follows it.
      writeFile(
        root,
        "key-tool",
        `${PROGRAM_START}error: expected ${TEST_PRIVATE_KEY_HEADER} at the start of the key file, found something else\n`,
      );
      const first = runStop(root, false);
      assert.equal(first.status, 0, first.stderr);
      assert.doesNotMatch(String(first.stderr), /blocked private key block/u);
      assert.equal(runStop(root, true).status, 0);
    });
  });

  // Each row is a program whose header text sits beside long text that is not key data; both layouts once blocked a real build.
  for (const [name, content] of [
    [
      "packed program strings on the header's line",
      `${PROGRAM_START}${TEST_PRIVATE_KEY_HEADER}Look for hardcoded credentialsAudit use of command executionDetect the usage of weak ciphersnode2273736754432320594787597656MapIter.Value called before Next\n`,
    ],
    [
      "a build path right after the header",
      `${PROGRAM_START}${TEST_PRIVATE_KEY_HEADER}\0/home/runner/work/Signer2/Signer2/src/PemKeyReader.c\0`,
    ],
  ] as const) {
    it(`releases a program with key-header text beside ${name}`, () => {
      withTempRepo((root) => {
        writeFile(root, "key-tool", content);
        const first = runStop(root, false);
        assert.equal(first.status, 0, first.stderr);
        assert.doesNotMatch(String(first.stderr), /blocked private key block/u);
        assert.equal(runStop(root, true).status, 0);
      });
    });
  }

  // Each row is the start of another kind of compiled program; a build output of any kind may hold header text with no key.
  for (const [kind, start] of [
    ["Windows program", windowsProgramStart()],
    ["macOS program", Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 7, 0, 0, 1])],
    [
      "Java class or macOS universal binary",
      Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 0x41]),
    ],
    ["WebAssembly module", Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])],
    ["static library", Buffer.from("!<arch>\n", "latin1")],
    ["Python bytecode file", Buffer.from([0xcb, 0x0d, 0x0d, 0x0a, 0, 0, 0, 0])],
  ] as const) {
    it(`releases a ${kind} that only contains key-header text`, () => {
      withTempRepo((root) => {
        writeFile(
          root,
          "tool.bin",
          Buffer.concat([
            start,
            Buffer.from(
              `\0${TEST_PRIVATE_KEY_HEADER}\0usage: tool [options]\0`,
              "latin1",
            ),
          ]),
        );
        const first = runStop(root, false);
        assert.equal(first.status, 0, first.stderr);
        assert.doesNotMatch(String(first.stderr), /blocked private key block/u);
        assert.equal(runStop(root, true).status, 0);
      });
    });
  }

  it("does not read every other byte of plain binary text as a token", () => {
    withTempRepo((root) => {
      // Like a library symbol table: ASCII with no NUL beside each character, whose every other byte spells a token shape.
      const interleaved = Array.from(
        TEST_GITHUB_TOKEN,
        (character) => `${character}x`,
      ).join("");
      writeFile(root, "libexample.so", `\0${interleaved}\n`);
      const first = runStop(root, false);
      assert.equal(first.status, 0, first.stderr);
      assert.doesNotMatch(String(first.stderr), /blocked GitHub token/u);
      assert.equal(runStop(root, true).status, 0);
    });
  });

  it("checks a long run of label words quickly", () => {
    withTempRepo((root) => {
      // A megabyte run of repeated label words with no token must finish well inside the scan budget.
      writeFile(root, "labels.bin", `\0${"TOKEN".repeat(209_715)}\n`);
      const started = performance.now();
      const result = runStop(root, false);
      assert.equal(result.status, 0, result.stderr);
      assert.doesNotMatch(String(result.stderr), /budget/u);
      assert.ok(performance.now() - started < 15_000, "the Stop took too long");
    });
  });
});

describe("POSIX staging", { skip: process.platform === "win32" }, () => {
  // A child process writes a staged copy and dies before cleanup. The next Stop must reclaim only copies it can prove were abandoned.
  it("removes staged copies left behind by a killed earlier Stop", () => {
    withTempRepo((root) => {
      const scratch = mkdtempSync(join(tmpdir(), "goat-flow-staged-sweep-"));
      try {
        const environment = { TMPDIR: scratch, TMP: scratch, TEMP: scratch };
        const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000);

        // Allocate a real staged copy via the generated runtime and kill the child mid-scan.
        const killedChild = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `import { writeSync } from "node:fs";
import { withStagedCopy } from ${JSON.stringify(GENERATED_RECOVERY_MODULE_URL)};
withStagedCopy(30, (descriptor) => {
  writeSync(descriptor, "abandoned staged blob\\n");
  process.kill(process.pid, "SIGKILL");
  return true;
});`,
          ],
          { env: { ...process.env, ...environment }, encoding: "utf8" },
        );
        assert.equal(killedChild.signal, "SIGKILL", killedChild.stderr);

        const stagingRoot = expectedPrivateStagingRoot(scratch);
        assert.equal(
          existsSync(stagingRoot),
          true,
          "killed scan must leave the dedicated private staging root",
        );
        const createdCopies = readdirSync(stagingRoot);
        assert.equal(createdCopies.length, 1);
        const abandonedName = createdCopies[0] as string;
        assert.match(abandonedName, /^copy-/u);
        const abandonedCopy = join(stagingRoot, abandonedName);
        const abandonedOwner = join(abandonedCopy, "owner.json");
        const abandonedBlob = join(abandonedCopy, "blob");
        assert.deepEqual(readdirSync(abandonedCopy).sort(), [
          "blob",
          "owner.json",
        ]);
        assert.equal(statSync(stagingRoot).mode & 0o777, 0o700);
        assert.equal(statSync(abandonedCopy).mode & 0o777, 0o700);
        assert.equal(statSync(abandonedOwner).mode & 0o777, 0o600);
        assert.equal(statSync(abandonedBlob).mode & 0o777, 0o600);
        const deadPid = (
          JSON.parse(readFileSync(abandonedOwner, "utf8")) as { pid: number }
        ).pid;

        // Negative controls: unrelated temp dir, legacy folder, live owner, unexpected extra file, and corrupt marker.
        const unrelated = join(scratch, "goat-flow-staged-blob-unrelated");
        const unrelatedFile = join(unrelated, "user-notes.txt");
        mkdirSync(unrelated);
        writeFileSync(unrelatedFile, "unrelated tool data\n");
        utimesSync(unrelated, twoHoursAgo, twoHoursAgo);

        const legacyStale = join(scratch, "goat-flow-staged-blob-stale");
        mkdirSync(legacyStale);
        writeFileSync(join(legacyStale, "blob"), "legacy staged copy\n");
        utimesSync(legacyStale, twoHoursAgo, twoHoursAgo);

        const liveCopy = seedOwnedControlCopy(
          stagingRoot,
          "copy-live-owner",
          process.pid,
          twoHoursAgo,
        );
        const unexpectedCopy = seedOwnedControlCopy(
          stagingRoot,
          "copy-unexpected-extra",
          deadPid,
          twoHoursAgo,
          "extra.txt",
        );
        const corruptCopy = join(stagingRoot, "copy-corrupt-marker");
        mkdirSync(corruptCopy, { mode: 0o700 });
        const corruptOwner = join(corruptCopy, "owner.json");
        writeFileSync(corruptOwner, "{not valid json\n", { mode: 0o600 });
        utimesSync(corruptOwner, twoHoursAgo, twoHoursAgo);
        utimesSync(corruptCopy, twoHoursAgo, twoHoursAgo);

        // Non-positive createdAt must be rejected as an invalid marker and preserved.
        const zeroCreatedCopy = join(stagingRoot, "copy-zero-created-at");
        mkdirSync(zeroCreatedCopy, { mode: 0o700 });
        const zeroCreatedOwner = join(zeroCreatedCopy, "owner.json");
        writeFileSync(
          zeroCreatedOwner,
          `${JSON.stringify({
            schema: "goat-flow.staged-blob-copy.v1",
            pid: deadPid,
            createdAt: 0,
            // Keep the platform's normal owner marker so the invalid timestamp alone decides whether cleanup is safe.
            ownerUid: process.getuid?.() ?? null,
          })}\n`,
          { mode: 0o600 },
        );
        utimesSync(zeroCreatedOwner, twoHoursAgo, twoHoursAgo);
        utimesSync(zeroCreatedCopy, twoHoursAgo, twoHoursAgo);

        // Before aging, the dead-PID allocation is still young and must stay untouched.
        writeFile(root, "scene.glb", BINARY_GLB_HEADER);
        runGit(root, ["add", "scene.glb"]);
        assert.equal(runStop(root, false, environment).status, 0);
        assert.equal(
          existsSync(abandonedCopy),
          true,
          "young abandoned copy must stay until stale age elapses",
        );

        // Once aged past the stale limit, a real Stop reclaims only the proven abandoned copy while scanning staged content.
        ageOwnedStagedCopy(abandonedCopy, twoHoursAgo);
        writeFile(root, "staged-secret.bin", `API_KEY=${TEST_API_TOKEN}\0\n`);
        runGit(root, ["add", "staged-secret.bin"]);
        const secretStop = runStop(root, false, environment);
        assert.equal(secretStop.status, 2, secretStop.stderr);
        assert.match(String(secretStop.stderr), /blocked API token/u);
        assert.equal(
          existsSync(abandonedCopy),
          false,
          "aged abandoned owned copy must be reclaimed",
        );
        assert.equal(
          existsSync(unrelated),
          true,
          "unrelated directory must survive staged-copy cleanup",
        );
        assert.equal(existsSync(unrelatedFile), true);
        assert.equal(
          existsSync(legacyStale),
          true,
          "legacy unowned folder must survive staged-copy cleanup",
        );
        assert.equal(
          existsSync(liveCopy),
          true,
          "aged allocation owned by a live process must survive cleanup",
        );
        assert.equal(
          existsSync(join(unexpectedCopy, "extra.txt")),
          true,
          "aged allocation containing unexpected files must survive cleanup",
        );
        assert.equal(
          existsSync(join(unexpectedCopy, "blob")),
          true,
          "staged blob inside unexpected-content allocation must remain intact",
        );
        assert.equal(
          existsSync(join(unexpectedCopy, "owner.json")),
          true,
          "owner marker inside unexpected-content allocation must remain intact",
        );
        assert.equal(
          existsSync(corruptOwner),
          true,
          "aged allocation with corrupt owner metadata must survive cleanup",
        );
        assert.equal(
          existsSync(zeroCreatedOwner),
          true,
          "aged allocation with non-positive createdAt must survive cleanup",
        );
        assert.deepEqual(
          readdirSync(stagingRoot).sort(),
          [
            "copy-corrupt-marker",
            "copy-live-owner",
            "copy-unexpected-extra",
            "copy-zero-created-at",
          ],
          "completed Stop must remove its own staged copy immediately",
        );

        // Replacing the staged binary with clean bytes still cleans up immediately without another Stop.
        writeFile(root, "staged-secret.bin", BINARY_GLB_HEADER);
        runGit(root, ["add", "staged-secret.bin"]);
        const cleanFirst = runStop(root, false, environment);
        assert.equal(cleanFirst.status, 0, cleanFirst.stderr);
        assert.doesNotMatch(String(cleanFirst.stderr), /blocked API token/u);
        assert.equal(runStop(root, true, environment).status, 0);
        assert.deepEqual(readdirSync(stagingRoot).sort(), [
          "copy-corrupt-marker",
          "copy-live-owner",
          "copy-unexpected-extra",
          "copy-zero-created-at",
        ]);
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    });
  });

  // Isolate descriptor and cleanup failures in a child process so the next scan inherits the original environment.
  it("closes descriptors on failed scans and keeps scan outcome when cleanup fails", () => {
    const scratch = mkdtempSync(join(tmpdir(), "goat-flow-staged-lifecycle-"));
    try {
      const environment = { TMPDIR: scratch, TMP: scratch, TEMP: scratch };
      const stagingRoot = expectedPrivateStagingRoot(scratch);
      const child = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import assert from "node:assert/strict";
import { closeSync, existsSync, readdirSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { withStagedCopy } from ${JSON.stringify(GENERATED_RECOVERY_MODULE_URL)};

const stagingRoot = ${JSON.stringify(stagingRoot)};

// Failed scan: descriptor is closed and own allocation is removed before the error propagates.
let failedDescriptor = -1;
assert.throws(
  () =>
    withStagedCopy(30, (descriptor) => {
      failedDescriptor = descriptor;
      writeSync(descriptor, "failed staged scan\\n");
      throw new Error("simulated staged scan failure");
    }),
  /simulated staged scan failure/u,
);
assert.throws(() => closeSync(failedDescriptor), { code: "EBADF" });
assert.deepEqual(readdirSync(stagingRoot), []);

// Simulate another sweeper completing first on a host that permits unlinking open files.
withStagedCopy(30, () => {
  rmSync(join(stagingRoot, readdirSync(stagingRoot)[0]), { recursive: true });
  return true;
});

// Cleanup failure: unexpected sibling blocks rmdirSync, yet the scan outcome stays true and extra.txt survives.
let blockedCopyDir = "";
const outcome = withStagedCopy(30, (descriptor) => {
  writeSync(descriptor, "retained scan outcome\\n");
  const entries = readdirSync(stagingRoot);
  assert.equal(entries.length, 1);
  blockedCopyDir = join(stagingRoot, entries[0]);
  writeFileSync(join(blockedCopyDir, "extra.txt"), "keep me\\n");
  return true;
});
assert.equal(outcome, true);
assert.equal(existsSync(join(blockedCopyDir, "blob")), false);
assert.equal(existsSync(join(blockedCopyDir, "owner.json")), false);
assert.equal(existsSync(join(blockedCopyDir, "extra.txt")), true);`,
        ],
        { env: { ...process.env, ...environment }, encoding: "utf8" },
      );
      assert.equal(child.status, 0, child.stderr);
      assert.match(
        String(child.stderr),
        /inspect it and remove only staged-copy files \(blob, owner\.json\) while preserving any unrelated files/u,
      );
      assert.doesNotMatch(String(child.stderr), /delete it manually/u);
      assert.equal(
        child.stderr.match(/could not remove the temporary staged copy/gu)
          ?.length,
        1,
      );

      // An interrupted fallback allocation stays recoverable when the primary root is blocked.
      const blockedScratch = mkdtempSync(
        join(tmpdir(), "goat-flow-staged-fallback-"),
      );
      try {
        const blockedRoot = expectedPrivateStagingRoot(blockedScratch);
        writeFileSync(blockedRoot, "pre-existing blocker file\n");
        const fallbackEnv = {
          TMPDIR: blockedScratch,
          TMP: blockedScratch,
          TEMP: blockedScratch,
        };
        const fallbackRoot = blockedRoot + "-fallback";
        const interrupted = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            "import { withStagedCopy } from " +
              JSON.stringify(GENERATED_RECOVERY_MODULE_URL) +
              "; withStagedCopy(30, () => process.exit(3));",
          ],
          { env: { ...process.env, ...fallbackEnv }, encoding: "utf8" },
        );
        assert.equal(interrupted.status, 3, interrupted.stderr);
        const [abandoned] = readdirSync(fallbackRoot);
        assert.ok(abandoned);
        ageOwnedStagedCopy(
          join(fallbackRoot, abandoned),
          new Date(Date.now() - 2 * 3_600_000),
        );
        const fallbackChild = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `import assert from "node:assert/strict";
import { writeSync } from "node:fs";
import { withStagedCopy } from ${JSON.stringify(GENERATED_RECOVERY_MODULE_URL)};
const ok = withStagedCopy(30, (descriptor) => {
  writeSync(descriptor, "fallback staged blob\\n");
  return true;
});
assert.equal(ok, true);`,
          ],
          { env: { ...process.env, ...fallbackEnv }, encoding: "utf8" },
        );
        assert.equal(fallbackChild.status, 0, fallbackChild.stderr);
        assert.match(
          String(fallbackChild.stderr),
          /Using a separate private staging root/u,
        );
        assert.equal(existsSync(blockedRoot), true);
        assert.deepEqual(readdirSync(fallbackRoot), []);
        assert.equal(readdirSync(blockedScratch).length, 2);
      } finally {
        rmSync(blockedScratch, { recursive: true, force: true });
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
