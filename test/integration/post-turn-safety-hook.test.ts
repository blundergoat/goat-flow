/**
 * What the hook must block and must allow in changed content: real-looking tokens in every
 * assignment shape, placeholders that stay permitted, and the source-file carve-outs that
 * keep ordinary code from tripping credential guessing.
 * Every case runs the real hook against a real git repository, so a pass means the shipped
 * scanner behaves as asserted, not a reimplementation of it.
 */

import { symlinkTestOptions } from "../helpers/symlink-capability.js";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { UNSAFE_SINGLE_LINE_CHARACTER } from "../../src/cli/terminal-safe-text.js";
import {
  buildStopPayload,
  BINARY_GLB_HEADER,
  installPostTurnHook,
  launchRegisteredStop,
  withScannerFileFault,
  FORCE_BASH3_ENV_KEY,
  TEST_AWS_ACCESS_KEY,
  TEST_GITHUB_TOKEN,
  TEST_NPM_TOKEN,
  TEST_SLACK_TOKEN,
  TEST_API_TOKEN,
  TEST_UNDERSCORE_API_TOKEN,
  TEST_OPENAI_PROJECT_TOKEN,
  TEST_ANTHROPIC_API_TOKEN,
  withTempRepo,
  withUnbornTempRepo,
  writeUnmergedFile,
  writeFile,
  runGit,
  runHook,
  runWithGitClock,
  runHookCommand,
  commitAll,
  assertHookAllows,
  assertHookBlocks,
  TEST_CLIENT_SECRET,
  TEST_INI_PASSWORD,
  TEST_PRIVATE_KEY_HEADER,
  TEST_RSA_PRIVATE_KEY_HEADER,
  TEST_RSA_PRIVATE_KEY_FOOTER,
  TEST_RSA_PRIVATE_KEY_BODY,
  TEST_JWT_TOKEN,
  TEST_DOCUMENTED_AWS_PLACEHOLDER,
  TEST_DOCUMENTED_SLACK_PLACEHOLDER,
} from "./post-turn-safety-hook.helpers.js";

const POST_TURN_SCANNER_VARIANTS = [
  { displayName: "native scanner", forceBash3Fallback: "0" },
  { displayName: "Bash 3 compatibility scanner", forceBash3Fallback: "1" },
] as const;

const TEST_STRIPE_KEY = `sk_live_${"9aB8cD7eF6gH5iJ4kL3mN2oP"}`;
const TEST_GOOGLE_KEY = `AIza${"Sy9-aB8cD7eF6gH5iJ4kL3mN2oP1qR0sT_u"}`;

const CONFLICT_TEXT = "<<<<<<< HEAD\nleft\n=======\nright\n>>>>>>> topic\n";

describe("registered Stop credential warning", () => {
  for (const provider of ["claude", "codex"] as const) {
    it(`warns the ${provider} owner and keeps blocking an unchanged credential`, () => {
      withTempRepo((root) => {
        writeFile(root, ".gitignore", ".goat-flow/\n");
        installPostTurnHook(root);
        const path = "src/till.mjs";
        writeFile(root, path, "// staged change\n");
        runGit(root, ["add", path]);
        writeFile(root, path, `// staged change\n// ${TEST_AWS_ACCESS_KEY}\n`);
        // Compare the working and staged blob IDs without logging either file's contents.
        const originals = () => [
          runGit(root, ["hash-object", path]),
          runGit(root, ["rev-parse", `:${path}`]),
        ];
        const before = originals();
        for (const active of [false, true]) {
          const result = launchRegisteredStop(root, provider, active);
          assert.ok(
            !(result.stdout + result.stderr).includes(TEST_AWS_ACCESS_KEY),
          );
          const reply = JSON.parse(result.stdout || "{}");
          assert.equal(result.status, provider === "claude" ? 2 : 0);
          if (provider === "codex") assert.equal(reply.decision, "block");
          assert.equal(reply.continue, undefined);
          const warning =
            provider === "claude" ? reply.systemMessage : reply.reason;
          assert.match(warning ?? "", /revoke or rotate/iu);
          assert.match(warning, /src\/till\.mjs/u);
          assert.deepEqual(originals(), before);
        }
      });
    });

    it(`keeps ${provider} clean and conflict-only results free of rotation advice`, () => {
      withTempRepo((root) => {
        writeFile(root, ".gitignore", ".goat-flow/\n");
        installPostTurnHook(root);
        const clean = launchRegisteredStop(root, provider);
        assert.equal(clean.status, 0);
        assert.doesNotMatch(
          clean.stdout + clean.stderr,
          /revoke|rotate|block/iu,
        );
        writeFile(root, "notes.txt", CONFLICT_TEXT);
        const conflict = launchRegisteredStop(root, provider);
        assert.equal(conflict.status, provider === "claude" ? 2 : 0);
        if (provider === "codex")
          assert.equal(JSON.parse(conflict.stdout).decision, "block");
        assert.match(
          conflict.stdout + conflict.stderr,
          /merge conflict marker/u,
        );
        assert.doesNotMatch(
          conflict.stdout + conflict.stderr,
          /revoke|rotate/iu,
        );
      });
    });
  }

  // A credential can sit beside an underscore or an assignment in a filename, where the content rules expect a word boundary or a config line.
  // The folders before it stay visible, because a blocked owner still has to find the file.
  for (const [name, path, hidden, shownTarget] of [
    [
      "a token",
      `src/${TEST_AWS_ACCESS_KEY}.mjs`,
      TEST_AWS_ACCESS_KEY,
      "src/[redacted path]",
    ],
    [
      "a token in a folder name",
      `backups/old/${TEST_AWS_ACCESS_KEY}/till.mjs`,
      TEST_AWS_ACCESS_KEY,
      "backups/old/[redacted path]",
    ],
    // The key check misses a key joined to a word, so a folder name long enough to hold one stays hidden too.
    [
      "a key joined to a word in a folder above an unsafe filename",
      `backups/old${TEST_API_TOKEN}/PASSWORD=${TEST_INI_PASSWORD}.ini`,
      TEST_API_TOKEN,
      "backups/[redacted path]",
    ],
    [
      "a token with no folder",
      `${TEST_AWS_ACCESS_KEY}.mjs`,
      TEST_AWS_ACCESS_KEY,
      "[redacted path]",
    ],
    [
      "an API key after an underscore",
      `backups/prefix_${TEST_API_TOKEN}.mjs`,
      TEST_API_TOKEN,
      "backups/[redacted path]",
    ],
    [
      "a Stripe key after an underscore",
      `backups/old_${TEST_STRIPE_KEY}.mjs`,
      TEST_STRIPE_KEY,
      "backups/[redacted path]",
    ],
    [
      "a Google key before an underscore",
      `backups/${TEST_GOOGLE_KEY}_backup.mjs`,
      TEST_GOOGLE_KEY,
      "backups/[redacted path]",
    ],
    [
      "a Google key before a hyphen in a folder name",
      `backups/${TEST_GOOGLE_KEY}-prod/till.mjs`,
      TEST_GOOGLE_KEY,
      "backups/[redacted path]",
    ],
    [
      "a password assignment",
      `settings/PASSWORD=${TEST_INI_PASSWORD}.ini`,
      TEST_INI_PASSWORD,
      "settings/[redacted path]",
    ],
    // This character makes a terminal draw the rest of the warning right to left.
    [
      "a text-direction character",
      "src/till\u202esjm.exe",
      "\u202e",
      "src/[redacted path]",
    ],
    // Windows cannot create a filename that contains a control character.
    ...(process.platform === "win32"
      ? []
      : [
          [
            "a bell character",
            "src/alert\u0007.mjs",
            "\u0007",
            "src/[redacted path]",
          ] as const,
        ]),
  ] as const) {
    it(`redacts a path holding ${name} from both sides of a blocking Stop`, () => {
      withTempRepo((root) => {
        writeFile(root, ".gitignore", ".goat-flow/\n");
        installPostTurnHook(root);
        writeFile(root, path, `// ${TEST_AWS_ACCESS_KEY}\n`);
        for (const provider of ["claude", "codex"] as const) {
          const { stdout, stderr } = launchRegisteredStop(root, provider);
          // JSON escapes control characters, so check the decoded reply as well as the raw streams.
          const reply = JSON.parse(stdout);
          const shown = `${stdout}${stderr}${reply.systemMessage}${reply.reason}`;
          assert.ok(!shown.includes(hidden));
          assert.ok(shown.includes(` ${shownTarget}`), shown);
        }
      });
    });
  }

  // Installed hooks cannot import the CLI's list, so this fails when the hook's own copy drifts from it.
  it("hides the same unsafe characters that the CLI hides", () => {
    assert.ok(
      readFileSync("src/hooks/post-turn/scanner.mts", "utf8").includes(
        `UNSAFE_PATH_CHARACTER =\n  /${UNSAFE_SINGLE_LINE_CHARACTER.source}/u;`,
      ),
    );
  });

  it("redacts a token in the path of a file it could not scan", () => {
    withTempRepo((root) => {
      writeFile(root, ".gitignore", ".goat-flow/\n");
      installPostTurnHook(root);
      writeFile(
        root,
        `logs/${TEST_AWS_ACCESS_KEY}.txt`,
        "ordinary text\n".repeat(80_000),
      );
      for (const provider of ["claude", "codex"] as const) {
        const { stdout, stderr } = launchRegisteredStop(root, provider);
        assert.ok(
          !(stdout + stderr).includes(TEST_AWS_ACCESS_KEY),
          `${provider} shows the token`,
        );
        assert.match(
          stdout + stderr,
          /oversized .* in logs\/\[redacted path\]/u,
          `${provider}: ${stdout}${stderr}`,
        );
      }
    });
  });

  it("keeps ordinary long and credential-related filenames readable", () => {
    withTempRepo((root) => {
      writeFile(root, ".gitignore", ".goat-flow/\n");
      installPostTurnHook(root);
      for (const path of [
        "docs/task-scheduling-and-other-long-file-names.md",
        "src/reset-password-token.mjs",
      ]) {
        writeFile(root, path, `// ${TEST_AWS_ACCESS_KEY}\n`);
        const { stdout } = launchRegisteredStop(root, "claude");
        assert.ok(JSON.parse(stdout).systemMessage.includes(`in ${path}.`));
        rmSync(join(root, path));
      }
    });
  });

  it("tells the claude owner how many other files hold a credential", () => {
    withTempRepo((root) => {
      writeFile(root, ".gitignore", ".goat-flow/\n");
      installPostTurnHook(root);
      // Two credential families in one file still count as one place to look.
      writeFile(
        root,
        "a.mjs",
        `// ${TEST_AWS_ACCESS_KEY}\n// ${TEST_API_TOKEN}\n`,
      );
      writeFile(root, "b.mjs", `// ${TEST_AWS_ACCESS_KEY}\n`);
      /**
       * Ends a Claude turn in the repository as it stands now.
       *
       * @returns the message that the hook shows the owner
       */
      const warning = () =>
        JSON.parse(launchRegisteredStop(root, "claude").stdout).systemMessage;
      assert.match(warning(), /in a\.mjs and 1 other file\. /u);
      writeFile(root, "c.mjs", `// ${TEST_AWS_ACCESS_KEY}\n`);
      assert.match(warning(), /in a\.mjs and 2 other files\. /u);
    });
  });

  it("shows the codex owner a credential found after twenty conflicts", () => {
    withTempRepo((root) => {
      writeFile(root, ".gitignore", ".goat-flow/\n");
      installPostTurnHook(root);
      for (let index = 10; index < 30; index += 1)
        writeFile(root, `a${index}.txt`, CONFLICT_TEXT);
      writeFile(root, "z.mjs", `// ${TEST_AWS_ACCESS_KEY}\n`);
      const { decision, reason } = JSON.parse(
        launchRegisteredStop(root, "codex").stdout,
      );
      assert.equal(decision, "block");
      assert.match(reason, /z\.mjs.*revoke or rotate/iu);
      assert.match(reason, /a10\.txt/u);
    });
  });
});

describe("registered Stop with an unfinished merge", () => {
  for (const provider of ["claude", "codex", "antigravity"] as const) {
    it(`ends the ${provider} turn with one unmerged-file warning`, () => {
      withTempRepo((root) => {
        writeFile(root, ".gitignore", ".goat-flow/\n");
        installPostTurnHook(root);
        writeUnmergedFile(root, "README.md", CONFLICT_TEXT);
        for (const withBinary of [false, true]) {
          if (withBinary) writeFile(root, "icon.glb", BINARY_GLB_HEADER);
          const result = launchRegisteredStop(root, provider);
          assert.equal(result.status, 0, result.stderr);
          const reply = result.stdout.trim() ? JSON.parse(result.stdout) : {};
          if (provider === "antigravity")
            assert.deepEqual(reply, { decision: "allow" });
          else assert.equal(reply.decision, undefined, result.stdout);
          if (provider === "codex") assert.equal(result.stderr, "");
          const warning =
            provider === "codex" ? reply.systemMessage : result.stderr;
          assert.equal(typeof warning, "string");
          assert.equal((warning.match(/unmerged/giu) ?? []).length, 1, warning);
          assert.match(
            warning,
            /Git reports 1 unmerged file\. Leave the conflict markers for the user to resolve\./u,
          );
          assert.equal(warning.includes("1 binary file checked"), withBinary);
        }
      });
    });
  }
});

describe("post-turn-safety hook: secret and marker detection", () => {
  it("removes the native scan workspace when the process exits", () => {
    withTempRepo((root) => {
      const temporaryRoot = mkdtempSync(
        join(tmpdir(), "goat-flow-post-turn-workspace-"),
      );
      try {
        const result = runHook(root, {
          TMPDIR: temporaryRoot,
          [FORCE_BASH3_ENV_KEY]: "0",
        });

        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(readdirSync(temporaryRoot), []);
      } finally {
        rmSync(temporaryRoot, { recursive: true, force: true });
      }
    });
  });

  describe("must-block fixtures", () => {
    const fixtures = [
      {
        name: "full merge conflict",
        path: "src/conflict.txt",
        content: [
          "<<<<<<< HEAD",
          "left",
          "=======",
          "right",
          ">>>>>>> branch",
          "",
        ].join("\n"),
        pattern: /merge conflict marker/u,
      },
      {
        name: "AWS access key",
        path: ".env",
        content: `AWS_ACCESS_KEY_ID=${TEST_AWS_ACCESS_KEY}\n`,
        pattern: /AWS access key/u,
      },
      {
        name: "GitHub token",
        path: "tokens.env",
        content: `GITHUB_TOKEN=${TEST_GITHUB_TOKEN}\n`,
        pattern: /GitHub token/u,
      },
      {
        name: "npm token",
        path: "tokens.env",
        content: `NPM_TOKEN=${TEST_NPM_TOKEN}\n`,
        pattern: /npm token/u,
      },
      {
        name: "Slack token",
        path: "tokens.env",
        content: `SLACK_BOT_TOKEN=${TEST_SLACK_TOKEN}\n`,
        pattern: /Slack token/u,
      },
      {
        name: "OpenAI token",
        path: "tokens.env",
        content: `OPENAI_API_KEY=${TEST_API_TOKEN}\n`,
        pattern: /API token/u,
      },
      {
        name: "RSA private key block",
        path: "private.pem",
        content: [
          TEST_RSA_PRIVATE_KEY_HEADER,
          TEST_RSA_PRIVATE_KEY_BODY,
          TEST_RSA_PRIVATE_KEY_FOOTER,
          "",
        ].join("\n"),
        pattern: /private key block/u,
      },
      {
        name: "bare hardcoded client secret",
        path: "config.yaml",
        content: `client_secret: ${TEST_CLIENT_SECRET}\n`,
        pattern: /credential assignment \(client_secret\)/u,
      },
      {
        name: "ini password",
        path: "app.ini",
        content: `password=${TEST_INI_PASSWORD}\n`,
        pattern: /credential assignment \(password\)/u,
      },
      {
        name: "quoted opaque password",
        path: "settings.yaml",
        content: `password: "${TEST_INI_PASSWORD}"\n`,
        pattern: /credential assignment \(password\)/u,
      },
    ];

    // Each case creates a temporary Git repo, writes the secret fixture, and runs the hook.
    for (const fixture of fixtures) {
      it(`blocks ${fixture.name}`, () => {
        withTempRepo((projectRoot) => {
          writeFile(projectRoot, fixture.path, fixture.content);

          assertHookBlocks(projectRoot, fixture.pattern);
        });
      });
    }
  });

  describe("must-pass fixtures", () => {
    const fixtures = [
      {
        name: "Symfony env and parameter references",
        path: "config/packages/secrets.yaml",
        content: [
          "se" + "cret: '%env(APP_SECRET)%'",
          "se" + 'cret: "%env(APP_SECRET)%"',
          "pass" + "word: '%database_password%'",
          "se" + "cret: '%mercure_jwt_secret%'",
          "client_se" +
            "cret: '%env(string:key:xero_client_secret:json:aws_secret:ENV_AWSPROD_EU_XERO)%'",
          "private_key: '%env(string:key:braintree_private_key:json:aws_secret:ENV_AWSPROD_EU_BRAINTREE)%'",
          "bearer_to" + "ken: '%env(API_TOKEN)%'",
          "",
        ].join("\n"),
      },
      {
        name: "human-readable credential prose",
        path: "translations/security.yaml",
        content: [
          "password: 'Please enter your password'",
          "token: 'Your verification token has expired'",
          "secret: 'Keep this secret safe at all times'",
          "",
        ].join("\n"),
      },
      {
        name: "template interpolations",
        path: "config/templates.yaml",
        content: [
          'api_key: "${API_TOKEN}"',
          "pass" + 'word: "$(secretctl read database_password)"',
          "secret: '{{ vault.secret }}'",
          "client_secret: '<%= ENV.fetch(\"CLIENT_SECRET\") %>'",
          "",
        ].join("\n"),
      },
      {
        name: "Markdown setext heading",
        path: "docs.md",
        content: "Section\n=======\n",
      },
    ];

    // Each case creates a temporary Git repo, writes the safe fixture, and runs the hook.
    for (const fixture of fixtures) {
      it(`allows ${fixture.name}`, () => {
        withTempRepo((projectRoot) => {
          writeFile(projectRoot, fixture.path, fixture.content);

          assertHookAllows(projectRoot);
        });
      });
    }
  });

  it("blocks a new finding that carries its own suppression marker", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        ".env",
        `API_KEY=${TEST_API_TOKEN} # goat-flow-allow-secret\n`,
      );

      const result = assertHookBlocks(root, /API token/u);
      assert.equal(result.stderr.includes(TEST_API_TOKEN), false);
    });
  });

  it("leaves an unchanged reviewed suppression outside changed scope", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "reviewed.env",
        `API_KEY=${TEST_API_TOKEN} # goat-flow-allow-secret\n`,
      );
      commitAll(root, "record reviewed suppression");
      writeFile(root, "notes.txt", "safe user-facing change\n");

      assertHookAllows(root);
    });
  });

  // Fixture purpose: covers segmented provider tokens that must never appear in hook feedback.
  const providerTokenFixtures = [
    {
      displayName: "underscore token",
      path: "underscore.txt",
      value: TEST_UNDERSCORE_API_TOKEN,
    },
    {
      displayName: "OpenAI project token",
      path: "openai-project.txt",
      value: TEST_OPENAI_PROJECT_TOKEN,
    },
    {
      displayName: "Anthropic token",
      path: "anthropic.txt",
      value: TEST_ANTHROPIC_API_TOKEN,
    },
  ];
  // Each current provider shape must give users the same safe diagnostic on both scanners.
  for (const providerTokenFixture of providerTokenFixtures) {
    // Separate names show whether native or compatibility scanning failed for the user.
    for (const scannerVariant of POST_TURN_SCANNER_VARIANTS) {
      // This case creates a temporary Git repo, writes a token, and runs the shell hook.
      it(`blocks the ${providerTokenFixture.displayName} with the ${scannerVariant.displayName} without printing its body`, () => {
        withTempRepo((projectRoot) => {
          writeFile(
            projectRoot,
            providerTokenFixture.path,
            `provider token ${providerTokenFixture.value}\n`,
          );
          const hookResult = runHook(projectRoot, {
            [FORCE_BASH3_ENV_KEY]: scannerVariant.forceBash3Fallback,
          });

          assert.equal(hookResult.status, 2, hookResult.stderr);
          assert.match(hookResult.stderr, /API token/u);
          assert.equal(
            hookResult.stderr.includes(providerTokenFixture.value),
            false,
          );
        });
      });
    }
  }

  // Each named case creates a temporary Git repo and sends malformed provider input.
  for (const scannerVariant of POST_TURN_SCANNER_VARIANTS) {
    it(`fails closed on malformed Stop input with the ${scannerVariant.displayName}`, () => {
      withTempRepo((projectRoot) => {
        const hookResult = runHook(
          projectRoot,
          { [FORCE_BASH3_ENV_KEY]: scannerVariant.forceBash3Fallback },
          "{invalid-json",
        );

        assert.equal(hookResult.status, 2, hookResult.stderr);
        assert.match(hookResult.stderr, /invalid Stop payload/iu);
      });
    });
  }

  it("runs self-test explicitly and rejects unknown options", () => {
    withTempRepo((root) => {
      const selfTestResult = runHookCommand(root, ["--self-test"]);
      assert.equal(selfTestResult.status, 0, selfTestResult.stderr);
      assert.match(selfTestResult.stdout, /post-turn-safety self-test: ok/u);

      const unknownOptionResult = runHookCommand(root, ["--unknown"]);
      assert.equal(unknownOptionResult.status, 2, unknownOptionResult.stderr);
      assert.match(unknownOptionResult.stderr, /Usage:/u);
    });
  });

  it("detects new hazards added to files that were already dirty", () => {
    withTempRepo((root) => {
      writeFile(root, "settings.env", "API_KEY=your_api_key_here\n");
      const firstPass = runHook(root, { [FORCE_BASH3_ENV_KEY]: "0" });
      assert.equal(firstPass.status, 0, firstPass.stderr);
      writeFile(
        root,
        "settings.env",
        `API_KEY=your_api_key_here\nAWS_ACCESS_KEY_ID=${TEST_AWS_ACCESS_KEY}\n`,
      );

      assertHookBlocks(root, /AWS access key/u);
    });
  });

  it("blocks staged-only secrets when the worktree copy is restored", () => {
    withTempRepo((root) => {
      writeFile(root, "settings.env", "API_KEY=your_api_key_here\n");
      commitAll(root, "add placeholder settings");
      writeFile(root, "settings.env", `API_KEY=${TEST_API_TOKEN}\n`);
      runGit(root, ["add", "settings.env"]);
      runGit(root, ["restore", "--worktree", "--source=HEAD", "settings.env"]);

      assertHookBlocks(root, /API token/u);
    });
  });

  it("blocks staged-only secrets before the first commit", () => {
    withUnbornTempRepo((root) => {
      writeFile(root, "config.env", `API_KEY=${TEST_API_TOKEN}\n`);
      runGit(root, ["add", "config.env"]);
      writeFile(root, "config.env", "API_KEY=your_api_key_here\n");

      assertHookBlocks(root, /API token/u);
    });
  });

  it("blocks high-confidence secrets in untracked text files", () => {
    withTempRepo((root) => {
      writeFile(root, ".env", `AWS_ACCESS_KEY_ID=${TEST_AWS_ACCESS_KEY}\n`);

      assertHookBlocks(root, /AWS access key/u);
    });
  });

  it(
    "does not follow untracked symlinks outside the repository",
    symlinkTestOptions(),
    () => {
      const outsideRoot = mkdtempSync(
        join(tmpdir(), "goat-flow-post-turn-symlink-"),
      );
      try {
        const outsideFile = join(outsideRoot, "outside.txt");
        writeFileSync(
          outsideFile,
          `AWS_ACCESS_KEY_ID=${TEST_AWS_ACCESS_KEY}\n`,
        );
        withTempRepo((root) => {
          symlinkSync(outsideFile, join(root, "untracked-link.txt"));

          assertHookAllows(root);
        });
      } finally {
        rmSync(outsideRoot, { recursive: true, force: true });
      }
    },
  );

  it("blocks private key blocks in tracked diffs", () => {
    withTempRepo((root) => {
      writeFile(root, "keys.txt", "safe\n");
      commitAll(root, "add key placeholder");
      writeFile(root, "keys.txt", `${TEST_PRIVATE_KEY_HEADER}\nabc\n`);

      assertHookBlocks(root, /private key block/u);
    });
  });

  it("blocks merge conflict markers in changed text", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "src/conflict.txt",
        "<<<<<<< HEAD\nleft\n=======\nright\n>>>>>>> branch\n",
      );

      assertHookBlocks(root, /merge conflict marker/u);
    });
  });

  it("allows safe placeholders in env examples", () => {
    withTempRepo((root) => {
      writeFile(root, ".env.example", "API_KEY=your_api_key_here\n");

      assertHookAllows(root);
    });
  });

  it("blocks real tokens on lines that also mention placeholder words", () => {
    withTempRepo((root) => {
      // The line contains "test", which previously short-circuited the whole
      // line past the raw token detectors and let the real token through.
      writeFile(root, "config.txt", `webhook_test = ${TEST_SLACK_TOKEN}\n`);

      assertHookBlocks(root, /Slack token/u);
    });
  });

  it("blocks API tokens when only the surrounding label is placeholder text", () => {
    withTempRepo((root) => {
      writeFile(root, "config.txt", `OPENAI test key ${TEST_API_TOKEN}\n`);

      assertHookBlocks(root, /API token/u);
    });
  });

  it("blocks bare sk-prefixed API tokens without a provider label", () => {
    withTempRepo((root) => {
      writeFile(root, "config.txt", `plain token ${TEST_API_TOKEN}\n`);

      assertHookBlocks(root, /API token/u);
    });
  });

  it("blocks exported credential assignments", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "settings.sh",
        "export API_KEY=live-secret-value-12345\n",
      );

      assertHookBlocks(root, /credential assignment \(API_KEY\)/u);
    });
  });

  it("blocks quoted credential assignments containing hash characters", () => {
    withTempRepo((root) => {
      writeFile(root, ".env", 'API_KEY="live-secret#value-12345"\n');

      assertHookBlocks(root, /credential assignment \(API_KEY\)/u);
    });
  });

  it("blocks lowercase credential assignment keys", () => {
    withTempRepo((root) => {
      writeFile(root, "settings.env", "api_key=live-secret-value-12345\n");

      assertHookBlocks(root, /credential assignment \(api_key\)/u);
    });
  });

  it("blocks Dockerfile ARG and ENV credential assignments", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "Dockerfile",
        [
          "ARG CLIENT_SECRET=LiteralDockerSecret123",
          "ARG AUTH_TOKEN LiteralDockerArgSecret123",
          'ENV API_TOKEN="LiteralDockerToken123"',
          "ENV SECRET_KEY LiteralDockerEnvSecret123",
          "",
        ].join("\n"),
      );

      const result = assertHookBlocks(
        root,
        /credential assignment \(CLIENT_SECRET\)/u,
      );
      assert.match(result.stderr, /credential assignment \(AUTH_TOKEN\)/u);
      assert.match(result.stderr, /credential assignment \(API_TOKEN\)/u);
      assert.match(result.stderr, /credential assignment \(SECRET_KEY\)/u);
    });
  });

  it("blocks Dockerfile multi-assignment ENV credentials", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "Dockerfile",
        [
          "ENV SAFE=x API_TOKEN=LiteralDockerToken123",
          "ENV CLIENT_SECRET=LiteralDockerSecret123 SAFE=x",
          "",
        ].join("\n"),
      );

      const result = assertHookBlocks(
        root,
        /credential assignment \(API_TOKEN\)/u,
      );
      assert.match(result.stderr, /credential assignment \(CLIENT_SECRET\)/u);
    });
  });

  it("allows Dockerfile non-secret multi-assignment ENV values", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "Dockerfile",
        [
          "ENV SAFE=x TOKEN_COUNT=LiteralTokenCount123 API_TOKEN=$BUILD_TOKEN",
          "ARG CLIENT_SECRET",
          "# ENV API_TOKEN=LiteralDockerToken123",
          "",
        ].join("\n"),
      );

      assertHookAllows(root);
    });
  });

  it("blocks literal credential assignment forms", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "settings.env",
        [
          `API_TOKEN = "${TEST_GITHUB_TOKEN}"`,
          'export SECRET_KEY="aVeryLongRealSecretValue123"',
          "pass" + 'word = "hunter2hunter2hunter2"',
          `api_key: "${TEST_API_TOKEN}"`,
          "CLIENT_SECRET=Zx9AbCdEf123456",
          'CLIENT_SECRETS="Zx9AbCdEf123456"',
          'DB_PASSWORDS="dbPasswordValue123"',
          "auth_token = 8f3c1a9b7e2d4f60aa11",
          `bearer_token = ${TEST_JWT_TOKEN}`,
          "",
        ].join("\n"),
      );

      const result = assertHookBlocks(
        root,
        /credential assignment \(API_TOKEN\)/u,
      );
      assert.match(result.stderr, /credential assignment \(SECRET_KEY\)/u);
      assert.match(result.stderr, /credential assignment \(password\)/u);
      assert.match(result.stderr, /credential assignment \(api_key\)/u);
      assert.match(result.stderr, /credential assignment \(CLIENT_SECRET\)/u);
      assert.match(result.stderr, /credential assignment \(CLIENT_SECRETS\)/u);
      assert.match(result.stderr, /credential assignment \(DB_PASSWORDS\)/u);
      assert.match(result.stderr, /credential assignment \(auth_token\)/u);
      assert.match(result.stderr, /credential assignment \(bearer_token\)/u);
    });
  });

  it("blocks camelCase credential assignment keys", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "settings.yaml",
        [
          'clientSecret: "CamelClientSecret123"',
          'authToken: "CamelAuthToken123"',
          'refreshToken: "CamelRefreshToken123"',
          'secretKey: "CamelSecretKey123"',
          'privateKey: "CamelPrivateKey123"',
          "",
        ].join("\n"),
      );

      const result = assertHookBlocks(
        root,
        /credential assignment \(clientSecret\)/u,
      );
      assert.match(result.stderr, /credential assignment \(authToken\)/u);
      assert.match(result.stderr, /credential assignment \(refreshToken\)/u);
      assert.match(result.stderr, /credential assignment \(secretKey\)/u);
      assert.match(result.stderr, /credential assignment \(privateKey\)/u);
    });
  });

  it("allows excluded camelCase credential metadata keys", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "settings.yaml",
        [
          'tokenCount: "LiteralTokenCount123"',
          'secretName: "LiteralSecretName123"',
          'passwordField: "LiteralPasswordField123"',
          'clientSecretId: "CamelSecretId123"',
          'notASecret: "LiteralNotSecret123"',
          'nonSecret: "LiteralNonSecret123"',
          'notAToken: "LiteralNotToken123"',
          "authToken: getToken()",
          "clientSecret: config.clientSecret",
          "",
        ].join("\n"),
      );

      assertHookAllows(root);
    });
  });

  it("allows interpolated double-quoted credential expressions", () => {
    withTempRepo((root) => {
      writeFile(root, ".env.local", 'API_KEY="${PREFIX}SecretValue123"\n');

      assertHookAllows(root);
    });
  });

  it("allows token-like source-code expressions", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "query_scrub.py",
        [
          'tokens = re.findall(r"[a-z0-9]+", message)',
          "token_count = len(items)",
          'next_token = page["next_token"]',
          "access_token = get_token()",
          "self.tokens = tokens",
          "tokenizer = build_tokenizer(cfg)",
          "secret = compute_secret(seed)",
          'password_field = form["password"]',
          "refresh_token = cached_token",
          "auth_token = settings.API_TOKEN1",
          "auth_token = SETTINGS.API_TOKEN1",
          "password = config.DEFAULT_PASSWORD1",
          "password = Config.DEFAULT_PASSWORD1",
          "client_secret = prefix+Suffix123",
          "client_secret = PREFIX+Suffix123",
          "",
        ].join("\n"),
      );

      assertHookAllows(root);
    });
  });

  it("does not run generic credential-assignment guessing in source files", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "app.py",
        [
          'API_TOKEN = "LiteralSourceSecret123"',
          'CLIENT_SECRET = "ClientSourceSecret123"',
          "",
        ].join("\n"),
      );

      assertHookAllows(root);
    });
  });

  it("keeps provider token scanning active in source files", () => {
    withTempRepo((root) => {
      writeFile(root, "app.py", `API_TOKEN = "${TEST_API_TOKEN}"\n`);

      assertHookBlocks(root, /API token/u);
    });
  });

  it("blocks token values with placeholder words embedded as ordinary characters", () => {
    withTempRepo((root) => {
      writeFile(root, "config.txt", `GITHUB_TOKEN=${TEST_GITHUB_TOKEN}\n`);

      assertHookBlocks(root, /GitHub token/u);
    });
  });

  it("allows documented example tokens whose value is a known placeholder", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "docs.md",
        [
          `AWS_ACCESS_KEY_ID=${TEST_DOCUMENTED_AWS_PLACEHOLDER}`,
          `SLACK_BOT_TOKEN=${TEST_DOCUMENTED_SLACK_PLACEHOLDER}`,
          "",
        ].join("\n"),
      );

      assertHookAllows(root);
    });
  });
});

// The NUL bytes in this GLB header select the binary check even for an untracked file.
const GLB_BYTES = Buffer.from([103, 108, 84, 70, 2, 0, 0, 0]);
const BINARY_WARNING =
  /binary files? checked for embedded secrets\. No findings\. Full text coverage unavailable\. No action required\./u;
const SCRATCHPAD = ".goat-flow/scratchpad";

/** Run Stop callbacks in order and require each listed exit status.
 *
 * @param root - disposable repository the user changed
 * @param activeFlags - `stop_hook_active` for each callback, in order
 * @param statuses - expected exit status for the callback at the same index
 * @param sessionId - provider session shared by the callbacks; one cycle by default
 * @param env - scanner overrides; empty keeps the default limits
 * @returns each captured result, in callback order
 */
function assertStops(
  root: string,
  activeFlags: boolean[],
  statuses: number[],
  sessionId = "binary-gap",
  env: Record<string, string> = {},
) {
  return activeFlags.map((isActive, index) => {
    const result = runHook(root, env, buildStopPayload(sessionId, isActive));
    assert.equal(result.status, statuses[index], `${index}: ${result.stderr}`);
    return { stdout: String(result.stdout), stderr: String(result.stderr) };
  });
}

/** List the scanner records in a project; an empty list means no replay state survives.
 *
 * @param root - disposable repository whose scratchpad holds the records
 * @param prefix - record family to list; the scanner family by default
 * @returns matching record names; empty when the scratchpad is missing
 */
function stateRecords(root: string, prefix = "post-turn-safety-reentry-v1-") {
  const directory = join(root, SCRATCHPAD);
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter((name) => name.startsWith(prefix));
}

describe("limited binary coverage", () => {
  const managed = {
    GOAT_FLOW_HOOK_PROVIDER: "codex",
    GOAT_FLOW_HOOK_EVENT: "turn-stop",
    GOAT_FLOW_HOOK_PROVIDER_MODE: "managed",
    GOAT_FLOW_HOOK_ADAPTER_VERSION: "1",
    GOAT_FLOW_HOOK_RESULT_PROTOCOL: "goat-flow.hook-result.v1",
  };

  for (const fault of [
    "timeout-rev-parse",
    "timeout-untracked",
    "expire-untracked",
  ]) {
    it(`keeps an empty scan incomplete on ${fault} without infrastructure recovery`, () => {
      withTempRepo((root) => {
        const { result, trace } = runWithGitClock(root, fault);
        assert.equal(result.status, 2);
        assert.match(String(result.stderr), /budget 60s exceeded/u);
        assert.equal(trace.at(-1)?.name, fault.replace(/^[^-]+-/u, ""));
        assert.deepEqual(stateRecords(root), []);
      });
    });
  }

  it("omits an unreliable file count when staged and working paths overlap on timeout", () => {
    withTempRepo((root) => {
      writeFile(root, "one.txt", "one change\n");
      runGit(root, ["add", "one.txt"]);
      const { result, trace } = runWithGitClock(root, "timeout-numstat");
      assert.equal(trace.at(-1)?.name, "numstat");
      assert.equal(result.status, 2);
      assert.match(
        String(result.stderr),
        /scan incomplete.*budget 60s exceeded/u,
      );
      assert.doesNotMatch(String(result.stderr), /file\(s\) unscanned/u);
    });
  });

  it(
    "starts no Git blob copy if private staging used up the budget",
    { skip: process.platform === "win32" },
    () => {
      withTempRepo((root) => {
        writeFile(root, "scene.glb", GLB_BYTES);
        runGit(root, ["add", "scene.glb"]);
        const { result, trace } = runWithGitClock(root, "expire-before-copy");
        assert.equal(result.status, 2);
        assert.match(String(result.stderr), /budget 60s exceeded/u);
        assert.ok(!trace.some((call) => call.name === "cat-file"));
        assert.doesNotMatch(String(result.stderr), /temporary storage/u);
      });
    },
  );

  it(
    "reports a timed-out staged copy as a budget failure",
    { skip: process.platform === "win32" },
    () => {
      withTempRepo((root) => {
        writeFile(root, "scene.glb", GLB_BYTES);
        runGit(root, ["add", "scene.glb"]);
        const { result, trace } = runWithGitClock(root, "timeout-cat-file");
        assert.equal(trace.at(-1)?.name, "cat-file");
        assert.equal(result.status, 2);
        assert.match(String(result.stderr), /budget 60s exceeded/u);
        assert.doesNotMatch(String(result.stderr), /temporary storage/u);
      });
    },
  );

  it("retains a blocking binary finding when the second index pass times out", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "scene.glb",
        Buffer.from(`\0API_KEY=${TEST_API_TOKEN}\n`),
      );
      const { result, trace } = runWithGitClock(root, "timeout-index-2");
      assert.equal(trace.at(-1)?.name, "index-2");
      assert.equal(result.status, 2);
      assert.match(String(result.stderr), /blocked API token/u);
      assert.match(String(result.stderr), /budget 60s exceeded/u);
      assert.doesNotMatch(String(result.stderr), /No action required/u);
    });
  });

  for (const finding of [false, true]) {
    it(`reports a managed verification timeout with ${finding ? "a finding" : "no findings"}`, () => {
      withTempRepo((root) => {
        writeFile(
          root,
          "scene.glb",
          finding ? Buffer.from(`\0API_KEY=${TEST_API_TOKEN}\n`) : GLB_BYTES,
        );
        const { result, trace } = runWithGitClock(
          root,
          "timeout-index-2",
          60,
          managed,
        );
        assert.equal(result.status, 0);
        assert.equal(trace.at(-1)?.name, "index-2");
        const envelope = JSON.parse(String(result.stdout));
        assert.equal(envelope.outcome, finding ? "block" : "incomplete");
        assert.equal(
          envelope.reasonCode,
          finding ? "policy-blocked" : "coverage-incomplete",
        );
        assert.equal(envelope.coverage.status, finding ? "partial" : "none");
        assert.equal(envelope.binaryFilesChecked, undefined);
        assert.equal(envelope.execution.recovery, undefined);
        assert.match(String(result.stderr), /budget 60s exceeded/u);
        assert.doesNotMatch(
          String(result.stdout) + String(result.stderr),
          /No action required/u,
        );
        if (finding) assert.equal(envelope.findings[0].target, "scene.glb");
        else
          assert.match(
            envelope.findings[0].message,
            /budget 60s exceeded.*[Rr]etry/u,
          );
        assert.deepEqual(stateRecords(root), []);
      });
    });
  }

  it("reports completed checks without claiming full repository coverage", () => {
    withTempRepo((root) => {
      writeFile(root, "models/a.glb", GLB_BYTES);
      writeFile(root, "models/b.glb", GLB_BYTES);
      const replies = assertStops(root, [false, true, false], [0, 0, 0]);
      const warning =
        "post-turn-safety: 2 binary files checked for embedded secrets. No findings. Full text coverage unavailable. No action required.\n";
      assert.deepEqual(
        replies.map((result) => result.stderr),
        [warning, warning, warning],
      );
      const [output] = assertStops(root, [false], [0], "binary-gap", managed);
      const envelope = JSON.parse(output?.stdout ?? "");
      assert.equal(envelope.outcome, "incomplete");
      assert.equal(envelope.reasonCode, "binary-checks-completed");
      assert.equal(envelope.binaryFilesChecked, 2);
      assert.deepEqual(Object.values(envelope.coverage), ["none", 1, 0, 1]);
      assert.equal(envelope.findings.length, 1);
      assert.match(envelope.findings[0].message, /2 GLB/u);
      assert.equal(envelope.execution.failureClass, undefined);
      assert.equal(envelope.execution.recovery, undefined);
      assert.deepEqual(stateRecords(root), []);
    });
  });

  it("counts all paths and retains a later finding beyond the diagnostic cap", () => {
    withTempRepo((root) => {
      for (let i = 0; i < 24; i++)
        writeFile(root, `image-${i}.webp`, GLB_BYTES);
      const [initial] = assertStops(root, [false], [0], "many", managed);
      assert.equal(JSON.parse(initial?.stdout ?? "").binaryFilesChecked, 24);
      writeFile(root, "z.txt", CONFLICT_TEXT);
      const [changed] = assertStops(root, [true], [0], "many", managed);
      const result = JSON.parse(changed?.stdout ?? "");
      assert.equal(result.outcome, "block");
      assert.equal(result.findings[0].target, "z.txt");
      assert.equal(result.binaryFilesChecked, undefined);
    });
  });

  it("rescans a same-size rewrite even when its mtime is restored", () => {
    withTempRepo((root) => {
      const name = "asset.glb";
      const hazardous = Buffer.from(`\0API_KEY=${TEST_API_TOKEN}\n`);
      writeFile(root, name, Buffer.alloc(hazardous.length));
      assertStops(root, [false], [0]);
      const path = join(root, name);
      const { atime, mtime } = statSync(path);
      writeFileSync(path, hazardous);
      utimesSync(path, atime, mtime);
      const [retry, fresh] = assertStops(root, [true, false], [2, 2]);
      assert.match(retry.stderr, /blocked API token/u);
      assert.match(fresh.stderr, /blocked API token/u);
    });
  });

  it("tracks additions, removals and renames and passes quietly once all binaries are gone", () => {
    withTempRepo((root) => {
      writeFile(root, "a.glb", GLB_BYTES);
      writeFile(root, "b.glb", GLB_BYTES);
      assertStops(root, [false], [0]);
      writeFile(root, "c.glb", GLB_BYTES);
      assert.match(assertStops(root, [true], [0])[0].stderr, /3 binary files/u);
      rmSync(join(root, "c.glb"));
      renameSync(join(root, "b.glb"), join(root, "d.glb"));
      assert.match(assertStops(root, [true], [0])[0].stderr, /2 binary files/u);
      for (const name of ["a.glb", "d.glb"]) rmSync(join(root, name));
      assert.equal(assertStops(root, [true], [0])[0].stderr, "");
      assert.deepEqual(stateRecords(root), []);
    });
  });

  it("checks both copies once per path and blocks a new staged-only secret", () => {
    withTempRepo((root) => {
      writeFile(root, "asset.glb", GLB_BYTES);
      runGit(root, ["add", "asset.glb"]);
      const edited = Buffer.from([103, 108, 84, 70, 3, 0, 0, 0]);
      writeFile(root, "asset.glb", edited);
      assert.match(
        assertStops(root, [false], [0])[0].stderr,
        /1 binary file checked/u,
      );
      writeFile(root, "asset.glb", `\0API_KEY=${TEST_API_TOKEN}\n`);
      runGit(root, ["add", "asset.glb"]);
      writeFile(root, "asset.glb", edited);
      const [retry, fresh] = assertStops(root, [true, false], [2, 2]);
      assert.match(retry.stderr, /blocked API token/u);
      assert.match(fresh.stderr, /blocked API token/u);
    });
  });

  it("blocks a real finding beside a binary before and after a warning", () => {
    withTempRepo((root) => {
      writeFile(root, "asset.glb", GLB_BYTES);
      writeFile(root, "conflict.txt", CONFLICT_TEXT);
      const conflictStops = assertStops(root, [false, true], [2, 2]);
      // Both the first and the repeated Stop still report the conflict marker.
      for (const [stop, result] of conflictStops.entries())
        assert.match(result.stderr, /merge conflict marker/u, `stop ${stop}`);
      rmSync(join(root, "conflict.txt"));
      assertStops(root, [true, true], [0, 0]);
      writeFile(root, "conflict.txt", CONFLICT_TEXT);
      const restoredStops = assertStops(root, [true, true], [2, 2]);
      // Restoring the marker blocks both Stops again, and the binary gap may not release them.
      for (const [stop, result] of restoredStops.entries()) {
        assert.match(result.stderr, /merge conflict marker/u, `stop ${stop}`);
        assert.doesNotMatch(result.stderr, BINARY_WARNING, `stop ${stop}`);
      }
    });
  });

  it("keeps blocking when an oversized or unavailable gap accompanies the binary", () => {
    withTempRepo((root) => {
      writeFile(root, "asset.glb", GLB_BYTES);
      writeFile(root, "notes.txt", "text longer than the lowered limit\n");
      const lowLimit = { GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES: "16" };
      const flags = [false, true, true];
      const oversizedStops = assertStops(root, flags, [2, 2, 2], "s", lowLimit);
      // Every Stop names the oversized file as not scanned.
      for (const [stop, result] of oversizedStops.entries())
        assert.match(
          result.stderr,
          /oversized untracked text not scanned/u,
          `stop ${stop}`,
        );
      rmSync(join(root, "notes.txt"));
      writeFile(root, "settings.env", "MODE=local\n");
      withScannerFileFault("readSync", (fault) => {
        const faultStops = assertStops(root, flags, [2, 2, 2], "s", fault);
        // Every Stop names the path the scanner could not read.
        for (const [stop, result] of faultStops.entries())
          assert.match(
            result.stderr,
            /untracked path unavailable/u,
            `stop ${stop}`,
          );
      });
    });
  });

  it("warns across sessions and direct runs but rejects malformed input", () => {
    withTempRepo((root) => {
      writeFile(root, "asset.glb", GLB_BYTES);
      assertStops(root, [false], [0]);
      assertStops(root, [true], [0], "other-session");
      assert.match(String(runHook(root).stderr), BINARY_WARNING);
      assert.equal(runHook(root, {}, "not JSON").status, 2);
      assert.deepEqual(stateRecords(root), []);
    });
  });

  // Writes and stages the reported mix in a disposable repository, then spawns the launcher across turns.
  it("warns once per registered Claude and Codex Stop without spending infrastructure retries", () => {
    withTempRepo((root) => {
      writeFile(root, ".gitignore", ".goat-flow/\n");
      commitAll(root, "ignore local hook state");
      installPostTurnHook(root);
      writeFile(root, "asset.glb", GLB_BYTES);
      const legacy = [false, true, true].map((flag) =>
        launchRegisteredStop(root, "claude", flag),
      );
      const legacyText = legacy.map((result) => result.stderr).join("\n");
      assert.deepEqual(
        legacy.map((result) => result.status),
        [0, 0, 0],
        legacyText,
      );
      assert.match(legacy[2]?.stderr ?? "", BINARY_WARNING);

      rmSync(join(root, "asset.glb"));
      const assets = [
        ...Array.from({ length: 12 }, (_, i) => `landscapes/${i}.webp`),
        "fonts/Inter-latin.woff2",
        "fonts/JetBrainsMono.woff2",
        "tech-team-avatar.png",
      ];
      for (const name of assets) writeFile(root, name, GLB_BYTES);
      runGit(root, ["add", ...assets]);
      const [details] = assertStops(root, [false], [0], "details", managed);
      const breakdown = JSON.parse(details.stdout).findings[0].message;
      assert.match(breakdown, /12 WebP/u);
      assert.match(breakdown, /2 WOFF2/u);
      assert.match(breakdown, /1 PNG/u);
      const replies = [
        launchRegisteredStop(root, "codex", false),
        launchRegisteredStop(root, "codex", true),
        launchRegisteredStop(root, "codex", false, "next"),
      ].map((result) => {
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stderr, "");
        return JSON.parse(result.stdout);
      });
      const warning = {
        systemMessage:
          "15 binary files checked for embedded secrets. No findings. Full text coverage unavailable. No action required.",
      };
      assert.deepEqual(replies, [warning, warning, warning]);
      assert.deepEqual(
        stateRecords(root, "post-turn-launcher-recovery-v1-"),
        [],
      );
    });
  });
});
