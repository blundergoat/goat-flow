/** Historical scanner regressions replayed by the shipped hook scanning suite. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  TEST_AWS_ACCESS_KEY,
  TEST_NPM_TOKEN,
  TEST_RSA_PRIVATE_KEY_BODY,
  TEST_RSA_PRIVATE_KEY_FOOTER,
  appendCommittedLine,
  assertHookAllows,
  assertHookBlocks,
  runGit,
  runHook,
  stageAppendedLine,
  withTempRepo,
  writeFile,
} from "./post-turn-safety-hook.helpers.js";

describe("payment keys, Google keys and connection passwords", () => {
  const stripeBody = "Ab3K".repeat(6);
  const googleBody = "aB7_-".repeat(7);
  const password = ["r9T", "h2%40V"].join("");
  // Substitute one password or host at a time in the same connection URL.
  const address = (credential: string, host = "db.acme.org") =>
    `postgres://reader:${credential}@${host}:5432/orders`;
  const samples = [
    "sk_test_" + stripeBody,
    "rk_test_" + stripeBody,
    "sk_live_" + "x".repeat(24),
    "rk_live_" + "x".repeat(24),
    "AIza" + "X".repeat(35),
    "AIza" + googleBody.slice(1),
    "AIza" + googleBody + "A",
    "task_live_" + stripeBody,
    "work_live_" + stripeBody,
    "prefixAIza" + googleBody,
    ...[
      "$DB_PASS",
      "$env:DB_PASS",
      "$1",
      "${DB_PASS}",
      "<value>",
      "[value]",
      "$$DB_PASS",
      "\\$DB_PASS",
      "%2$s",
      "db_password",
      "%s",
      "%(password)s",
      "***",
      "...",
      "changeme",
      "password",
      "your_password",
      "mypassword",
      "my_password",
      "secret",
      "YOUR_DB_PASSWORD_HERE",
      "reader",
    ].map((credential) => address(credential)),
    ...[
      "127.0.0.1",
      "localhost",
      "db",
      "host.docker.internal",
      "example.org",
      "db.example.com",
      "demo.test",
      "index.invalid",
    ].map((host) => address(password, host)),
    "redis://:$REDIS_PASSWORD@cache.acme.org",
  ];
  const findings = [
    ["Stripe secret", "sk_live_" + stripeBody, "Stripe live key", stripeBody],
    [
      "Stripe restricted",
      "rk_live_" + stripeBody,
      "Stripe live key",
      stripeBody,
    ],
    ["Google", "AIza" + googleBody, "Google API key", googleBody],
    ["database", address(password), "database password", password],
    [
      "non-sample domain",
      address(password, "db.example.team.org"),
      "database password",
      password,
    ],
    [
      "password with sample characters",
      address(["%s", "your", "$$Kq7"].join("")),
      "database password",
      "$$Kq7",
    ],
    [
      "short database",
      ["redis://u:", "q7", "@db.co"].join(""),
      "database password",
      "q7",
    ],
    [
      "password without a username",
      ["redis://:", "q7", "@db.co"].join(""),
      "database password",
      "q7",
    ],
  ] as const;

  it("still blocks a connection after a sample on the same line", () => {
    withTempRepo((root) => {
      writeFile(
        root,
        "urls.txt",
        `${address("reader")} ${address(password)}\n`,
      );
      const result = runHook(root);
      assert.equal(result.status, 2);
      assert.ok(!result.stderr.includes(password));
      assert.match(result.stderr, /blocked database password in urls\.txt/u);
    });
  });

  for (const copy of ["text", "staged-only", "binary"]) {
    // Writes the fixture and runs Stop. For a staged-only check, stage the file and replace its working copy with clean text.
    function scanCopy(root: string, content: string) {
      const path = "connection.dat";
      writeFile(
        root,
        path,
        copy === "binary" ? `\0${content}\0` : `${content}\n`,
      );
      if (copy === "staged-only") {
        runGit(root, ["add", "--", path]);
        writeFile(root, path, "clean worktree\n");
      }
      return runHook(root);
    }

    it(`allows samples and test keys in ${copy} content`, () => {
      withTempRepo((root) => {
        const result = scanCopy(root, samples.join("\n"));
        assert.equal(result.status, 0);
        assert.doesNotMatch(result.stderr, /blocked/u);
      });
    });

    for (const [name, credential, family, sensitivePart] of findings) {
      it(`blocks ${name} in ${copy} content without printing the value`, () => {
        withTempRepo((root) => {
          const result = scanCopy(root, credential);
          assert.ok(!(result.stdout + result.stderr).includes(sensitivePart));
          assert.equal(result.status, 2);
          const location = copy === "binary" ? "" : " (line 1)";
          assert.ok(
            result.stderr.includes(
              `blocked ${family} in connection.dat${location}`,
            ),
          );
        });
      });
    }
  }
});

/**
 * One recorded scanner scenario: the change a user made, optional scanner limits, and whether the Stop must block or allow it.
 *
 * Keep each `id` and `label` stable: together they form the test title that ties the row to the old scenario it replays.
 */
interface HistoricalScannerRow {
  id: string;
  label: string;
  // Writes the user's change into the fresh fixture repository before the hook runs.
  write: (root: string) => void;
  // A finding pattern that names the changed file; absent means the turn must be allowed.
  blocks?: RegExp;
  // Scanner limit settings for this run, such as `GOAT_FLOW_POST_TURN_SAFETY_MAX_SECONDS`; absent uses the defaults.
  env?: Record<string, string>;
  // Why this platform skips the row, such as Windows refusing a double quote in a file name; false or absent runs it.
  skip?: string | false;
}

// Each row replays one scenario first proven by a Bash reproduction script that no longer ships; ids keep that script's numbering.
//
// - A row without `blocks` records a shape the scanner allows today; most sit beside a `control:` row showing the same detector still fires.
// - `assertHookBlocks` and `assertHookAllows` run both scanner result variants and require them to agree.
// - Token-shaped values are assembled at runtime, so this file holds no literal the hook under test would flag.
describe("historical scanner regressions", () => {
  const awsKey = TEST_AWS_ACCESS_KEY;
  const awsLine = 'const probeKey = "' + awsKey + '";';
  const password = ["Xk9mQ2vR", "7tLp4Wz8"].join("");
  const dollarPassword = ["Xk9m", "Q2vR7tLp4Wz8"].join("$");
  const legacyNpmToken = ["6f1c2b7e-4d3a", "4b8f-9c21-7e5d0a9b3f46"].join("-");
  const stripeKey = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc"].join("_");
  const propertiesPath = "probe/app.properties";
  const yamlPath = "probe/config.yml";
  const envFilePath = "probe/app.env";
  const quoteNamedPath = 'probe/quote"name.txt';
  // Windows cannot create the quote-named file, so rows 7a and 7b skip there and run everywhere else.
  const quoteNameSkip =
    process.platform === "win32"
      ? "Windows file names cannot contain a double quote"
      : false;
  const awsKeyInSource = /AWS access key in src\/cli\.ts/u;
  const privateKeyInSource = /private key block in src\/cli\.ts/u;
  const awsKeyInQuoteName = /AWS access key in probe\/quote"name\.txt/u;
  // Builds a commented private-key header at runtime, so no complete header literal sits in this file.
  const privateKeyHeader = (kind: string) =>
    "// " + ["-----BEGIN", kind + "-----"].join(" ");
  // Builds the credential-assignment finding the scanner reports for one key in one file.
  const assignmentFinding = (key: string, path: string) =>
    new RegExp(
      "credential assignment \\(" +
        key +
        "\\) in " +
        path.replaceAll(".", "\\."),
      "u",
    );
  // Builds one npm registry login line for a `.npmrc` file.
  const npmrcLoginLine = (token: string) =>
    "//registry.npmjs.org/:_authToken=" + token + "\n";

  // Writes the line as an unstaged edit to the fixture's committed source file.
  const edit = (line: string) => (root: string) =>
    appendCommittedLine(root, "src/cli.ts", line);
  // Writes and stages the line in that source file; isIndexOnly then restores the worktree copy.
  const stage = (line: string, isIndexOnly: boolean) => (root: string) =>
    stageAppendedLine(root, "src/cli.ts", line, isIndexOnly);
  // Writes a new untracked file with the given content.
  const create = (path: string, content: string) => (root: string) =>
    writeFile(root, path, content);
  // Builds one table row; an absent pattern means the turn must be allowed.
  const row = (
    id: string,
    label: string,
    write: (root: string) => void,
    blocks?: RegExp,
  ): HistoricalScannerRow => ({
    id,
    label,
    write,
    blocks,
  });
  // Builds one limit row: a real token finding plus a malformed limit setting that must not hide it.
  const limit = (
    id: string,
    setting: string,
    limitValue: string,
  ): HistoricalScannerRow => ({
    ...row(
      id,
      `GOAT_FLOW_POST_TURN_SAFETY_${setting}=${limitValue}`,
      edit(awsLine),
      awsKeyInSource,
    ),
    env: { ["GOAT_FLOW_POST_TURN_SAFETY_" + setting]: limitValue },
  });
  const pemBody = [
    TEST_RSA_PRIVATE_KEY_BODY,
    TEST_RSA_PRIVATE_KEY_BODY,
    TEST_RSA_PRIVATE_KEY_FOOTER,
  ];

  const rows: readonly HistoricalScannerRow[] = [
    // 1-3: an added line starting `++` shows in the diff as `+++`, the same prefix as a file header, and must still be scanned.
    row("1b", "added line '++<token>'", edit("++" + awsKey), awsKeyInSource),
    row("1c", "added line '++ <token>'", edit("++ " + awsKey), awsKeyInSource),
    row(
      "2a",
      "staged '++<token>', worktree equals index",
      stage("++" + awsKey, false),
      awsKeyInSource,
    ),
    row(
      "2b",
      "staged '++ <token>', worktree equals index",
      stage("++ " + awsKey, false),
      awsKeyInSource,
    ),
    row(
      "2c",
      "staged '++<token>', line only in the index",
      stage("++" + awsKey, true),
      awsKeyInSource,
    ),
    row(
      "2d",
      "staged '++ <token>', line only in the index",
      stage("++ " + awsKey, true),
      awsKeyInSource,
    ),
    row(
      "3",
      "untracked file with both '++' lines",
      create("probe/plusplus.txt", `++${awsKey}\n++ ${awsKey}\n`),
      /AWS access key in probe\/plusplus\.txt/u,
    ),
    // 4: each private-key header form must block, even with no key body after it.
    row(
      "4",
      "PKCS#8 unencrypted header",
      edit(privateKeyHeader("PRIVATE KEY")),
      privateKeyInSource,
    ),
    row(
      "4",
      "PKCS#8 ENCRYPTED header",
      edit(privateKeyHeader("ENCRYPTED PRIVATE KEY")),
      privateKeyInSource,
    ),
    row(
      "4",
      "PGP PRIVATE KEY BLOCK header",
      edit(privateKeyHeader("PGP PRIVATE KEY BLOCK")),
      privateKeyInSource,
    ),
    // 5: credentials in config and source files; if the scanner starts catching an allow row, update that row on purpose.
    row(
      "5a",
      "control: password=<value> in .properties",
      create(propertiesPath, `password=${password}\n`),
      assignmentFinding("password", propertiesPath),
    ),
    row(
      "5b",
      "whitespace-delimited 'password <value>' in .properties",
      create(propertiesPath, `password ${password}\n`),
    ),
    row(
      "5c",
      "colon-delimited 'password: <value>' in .properties",
      create(propertiesPath, `password: ${password}\n`),
      assignmentFinding("password", propertiesPath),
    ),
    row(
      "5d",
      "control: inline YAML 'password: <value>'",
      create(yamlPath, `db:\n  password: ${password}\n`),
      assignmentFinding("password", yamlPath),
    ),
    row(
      "5e",
      "YAML block scalar 'password: |' + value line",
      create(yamlPath, `db:\n  password: |\n    ${password}\n`),
    ),
    row(
      "5g",
      "PEM body + footer hunk without its header",
      edit(pemBody.map((line) => "// " + line).join("\n")),
    ),
    row(
      "5j",
      "single-quoted value containing '$' in .env",
      create(envFilePath, `DB_PASSWORD='${dollarPassword}'\n`),
      assignmentFinding("DB_PASSWORD", envFilePath),
    ),
    row(
      "5k",
      "control: spring_datasource_password=<value>",
      create(propertiesPath, `spring_datasource_password=${password}\n`),
      assignmentFinding("spring_datasource_password", propertiesPath),
    ),
    row(
      "5l",
      "dotted key spring.datasource.password=<value>",
      create(propertiesPath, `spring.datasource.password=${password}\n`),
    ),
    row(
      "5m",
      ".npmrc _authToken=npm_<36 chars>",
      create(".npmrc", npmrcLoginLine(TEST_NPM_TOKEN)),
      /npm token in \.npmrc/u,
    ),
    row(
      "5n",
      ".npmrc _authToken=<legacy UUID-shaped token>",
      create(".npmrc", npmrcLoginLine(legacyNpmToken)),
    ),
    row(
      "5o",
      "Stripe sk_live_ value in source",
      edit('const stripeKey = "' + stripeKey + '";'),
      /Stripe live key in src\/cli\.ts/u,
    ),
    row(
      "5p",
      "Stripe sk_live_ value under STRIPE_SECRET_KEY in .env",
      create(envFilePath, `STRIPE_SECRET_KEY=${stripeKey}\n`),
      assignmentFinding("STRIPE_SECRET_KEY", envFilePath),
    ),
    // 6: a malformed limit setting, such as a leading-zero seconds value, must not hide a real token.
    limit("6a", "MAX_FINDINGS", "invalid"),
    limit("6b", "MAX_SECONDS", "08"),
    limit("6c", "MAX_SECONDS", "010"),
    // 7: a token in a file whose name contains a double quote must still be found and named.
    {
      ...row(
        "7a",
        "staged quote-named file, token added in the worktree",
        (root) => {
          writeFile(root, quoteNamedPath, "benign first line\n");
          runGit(root, ["add", "--", quoteNamedPath]);
          writeFile(root, quoteNamedPath, `benign first line\n${awsLine}\n`);
        },
        awsKeyInQuoteName,
      ),
      skip: quoteNameSkip,
    },
    {
      ...row(
        "7b",
        "the same file untracked (whole-file path)",
        create(quoteNamedPath, `benign first line\n${awsLine}\n`),
        awsKeyInQuoteName,
      ),
      skip: quoteNameSkip,
    },
  ];

  // Writes each row's change into a fresh repository and spawns the hook; a block must name the changed file.
  for (const historicalRow of rows) {
    it(
      `historical scanner ${historicalRow.id}: ${historicalRow.label}`,
      { skip: historicalRow.skip ?? false },
      () => {
        withTempRepo((root) => {
          historicalRow.write(root);
          // A row with a finding pattern expects a blocked Stop that names the file; a row without one expects the turn to pass.
          if (historicalRow.blocks)
            assertHookBlocks(root, historicalRow.blocks, historicalRow.env);
          else assertHookAllows(root, historicalRow.env);
        });
      },
    );
  }
});
