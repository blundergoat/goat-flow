/**
 * Native input primitives read and split provider commands before any policy rule judges them.
 *
 * They cover assignments, separators, env wrappers and each provider's tool-call fields.
 * A wrong primitive lets a rule judge different text from what the shell would run, or miss a form it must refuse.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  readPolicyPayload,
  parsePolicyPayload,
  detectPolicyOutputMode,
  extractPolicyToolName,
  extractPolicyCommandText,
  isPolicyShellTool,
  isPolicySecretFileTool,
} from "../../workflow/hooks/policy-input.mjs";
import {
  isInertHeredocConsumer,
  goatFlowCliConsumesHeredocData,
  heredocCommandListIsInert,
  joinPolicyContinuedLines,
  maskSafeQuotedHeredocBodies,
} from "../../workflow/hooks/policy-heredoc.mjs";
import {
  firstPolicyWordBase,
  normalizePolicyGitExecutableWord,
  findMatchingPolicyShellParen,
  dropFirstPolicyShellWord,
  policyArgvAfter,
  splitPolicyCommandWords,
  splitPolicyShellWordsAfter,
  splitPolicyShellWords,
  normalizeLeadingPolicyWord,
  stripPolicyXargsPayload,
  joinPolicyShellWords,
  stripPolicyWatchPayload,
  stripPolicyParallelPayload,
  stripPolicyAssignmentPrefix,
  splitIfs,
  normalizePolicyEnvPrefix,
  policyLiteralLineEnds,
} from "../../workflow/hooks/policy-words.mjs";
import {
  gitConfigKeyRunsCommand,
  gitConfigKeyMayHostCommand,
  gitConfigCommandPayload,
  isGitConfigSourceVariable,
  isGitConfigSourceAmbientlyExported,
  isGitCommandEnvironmentVariable,
  isGitConfigEnvironmentUnresolved,
  usesOnlyNullGitConfigFiles,
} from "../../workflow/hooks/policy-git.mjs";

describe("policy assignment and separator primitives", () => {
  it("reveals env children after known flags, directories and assignments while retaining uncertainty", () => {
    for (const [input, expected] of [
      ["-i NAME='a b' git status", "git status"],
      ["--unset NAME -uOTHER --chdir 'a b' -- git status", "git status"],
      ["--chdir=repo -C 'other repo' -0v git status", "git status"],
      ["--ignore-environment --null --debug NAME+=x git status", "git status"],
      ["--help", "--help"],
      ["", ""],
    ])
      assert.deepEqual(
        normalizePolicyEnvPrefix(input ?? ""),
        { kind: "command", command: expected },
        input,
      );
    for (const input of ["--unknown argument git push", "-u", "--chdir", "-S"])
      assert.deepEqual(
        normalizePolicyEnvPrefix(input),
        { kind: "unresolved" },
        input,
      );
  });

  it("removes one env split-string quote layer without hiding a quoted Git executable", () => {
    for (const [input, expected] of [
      ["-S 'git push'", "git push"],
      ["-S '\"git\" push'", '\"git\" push'],
      ["--split-string=\"'git' push\"", "'git' push"],
      ["-s '\"git\" status'", '\"git\" status'],
    ]) {
      const result = normalizePolicyEnvPrefix(input ?? "");
      assert.deepEqual(result, { kind: "command", command: expected }, input);
      if (result.kind === "command")
        assert.equal(
          firstPolicyWordBase(normalizeLeadingPolicyWord(result.command)),
          "git",
          input,
        );
    }
  });
  it("removes one complete assignment while retaining raw command quoting", () => {
    for (const [input, expected] of [
      ["NAME=value git status", "git status"],
      ["NAME+='a b'  \"git\" push", '\"git\" push'],
      ["NAME=\\ value\tgit status", "git status"],
      ["NAME=", ""],
      ["NAME='unterminated git push", ""],
    ])
      assert.equal(stripPolicyAssignmentPrefix(input ?? ""), expected, input);
    for (const input of [
      "",
      " NAME=x git push",
      "1NAME=x git push",
      "git status",
    ])
      assert.equal(stripPolicyAssignmentPrefix(input), null, input);
  });

  it("preserves literal fields and Bash read trailing-delimiter and first-line semantics", () => {
    for (const [input, separators, expected] of [
      ["", ";&|", []],
      [";", ";&|", [""]],
      [";;", ";&|", ["", ""]],
      ["a;;", ";&|", ["a", ""]],
      ["a;&b|c", ";&|", ["a", "", "b", "c"]],
      ["a;b\nc;d", ";&|", ["a", "b"]],
      ["\\path//λ/", "/", ["\\path", "", "λ"]],
      ['a,"b,c",', ",", ["a", '\"b', 'c\"']],
      ["  a | b  ", "|", ["  a ", " b  "]],
    ] as const)
      assert.deepEqual(splitIfs(input, separators), expected, input);
  });
});

describe("policy input primitives", () => {
  it("rejects damaged request bytes while preserving explicit checks and terminal LF semantics", () => {
    assert.equal(
      readPolicyPayload("", Buffer.from("echo safe\n\n")),
      "echo safe",
    );
    assert.equal(
      readPolicyPayload("echo explicit", Buffer.from([0xff])),
      "echo explicit",
    );
    assert.equal(
      readPolicyPayload("", Buffer.from("\uFEFFecho safe\r\n")),
      "\uFEFFecho safe\r",
    );
    assert.throws(
      () => readPolicyPayload("", Buffer.from([0xff])),
      /encoded data/u,
    );
    assert.throws(
      () => readPolicyPayload("", Buffer.from([0xf0, 0x9f])),
      /encoded data/u,
    );
  });

  for (const [name, payload] of [
    [
      "Claude",
      {
        tool_name: "Bash",
        tool_input: { command: "echo safe", file_path: ".env" },
      },
    ],
    [
      "Copilot object",
      {
        toolName: "bash",
        toolArgs: { command: "echo safe", file_path: ".env" },
      },
    ],
    [
      "Copilot encoded",
      {
        toolName: "bash",
        toolArgs: JSON.stringify({ command: "echo safe", file_path: ".env" }),
      },
    ],
    [
      "snake-case encoded",
      {
        tool_name: "Bash",
        tool_args: JSON.stringify({
          commandLine: "echo safe",
          SearchPath: ".env",
        }),
      },
    ],
    [
      "Antigravity",
      {
        toolCall: {
          name: "run_command",
          args: { CommandLine: "echo safe", AbsolutePath: ".env" },
        },
      },
    ],
  ] as const) {
    it(`extracts ${name} command and file targets without coercing fields`, () => {
      const parsed = parsePolicyPayload(JSON.stringify(payload));
      assert.match(extractPolicyToolName(parsed), /^(Bash|bash|run_command)$/u);
      assert.equal(extractPolicyCommandText(parsed), "echo safe .env");
      assert.equal(
        extractPolicyCommandText(parsed, "literal override"),
        "literal override",
      );
    });
  }

  it("extracts the captured Antigravity read_file Path without coercion", () => {
    const path = String.raw`C:\m61-fixture\control.txt`;
    for (const Path of [path, null, 17, { path }]) {
      assert.equal(
        extractPolicyCommandText({
          toolCall: { name: "read_file", args: { Path } },
        }),
        typeof Path === "string" ? path : "",
        JSON.stringify(Path),
      );
    }
    assert.equal(
      extractPolicyCommandText({
        toolCall: { args: { AbsolutePath: "existing.txt", Path: path } },
      }),
      "existing.txt",
    );
  });

  it("decodes Unicode escapes in field names, values and encoded tool arguments", () => {
    const parsed = parsePolicyPayload(
      String.raw`{"tool_\u006eame":"B\u0061sh","toolArgs":"{\"command\":\"echo \\u03bb\"}"}`,
    );
    assert.equal(extractPolicyToolName(parsed), "Bash");
    assert.equal(extractPolicyCommandText(parsed), "echo λ");
  });

  it("refuses malformed outer JSON without trusting malformed encoded arguments", () => {
    for (const payload of ["{", "null", "[]", '"text"', "{} trailing"]) {
      assert.throws(() => parsePolicyPayload(payload));
    }
    assert.equal(extractPolicyCommandText({ toolArgs: "{broken" }), "");
    assert.equal(extractPolicyCommandText({ tool_args: "[]" }), "");
    assert.equal(
      extractPolicyCommandText({
        tool_input: { command: "echo safe" },
        toolArgs: "{broken",
      }),
      "echo safe",
    );
  });

  it("preserves field precedence, path de-duplication and empty-input meaning", () => {
    assert.equal(extractPolicyToolName({}), "");
    assert.equal(
      extractPolicyToolName({ toolName: 12, tool_name: "Bash" }),
      "Bash",
    );
    assert.equal(
      extractPolicyCommandText({ command: false, input: ["git push"] }),
      "",
    );
    assert.equal(
      extractPolicyCommandText({
        tool_input: { command: "cat .env", path: ".env" },
        command: "echo other",
        toolArgs: { command: "echo nested" },
      }),
      "cat .env",
    );
    assert.equal(
      extractPolicyCommandText({ tool_input: { file_path: ".env" } }),
      ".env",
    );
  });

  it("selects a provider only from keys in the outer object", () => {
    for (const [payload, mode] of [
      ['{"tool_name":"Bash","description":"toolCall"}', "stderr-exit"],
      ['{"data":{"toolName":"bash","toolCall":{}}}', "stderr-exit"],
      ['[{"toolCall":{}}]', "stderr-exit"],
      [
        '{"toolName":"bash","toolArgs":{"tool_name":"toolCall"}}',
        "copilot-json",
      ],
      ['{"toolCall":{"args":{"toolName":"view"}}}', "antigravity-json"],
      [String.raw`{"tool\u004eame":"view"}`, "copilot-json"],
    ] as const)
      assert.equal(detectPolicyOutputMode(payload), mode, payload);
  });

  it("retains response-channel precedence for malformed provider requests", () => {
    assert.equal(detectPolicyOutputMode('{"toolName":'), "copilot-json");
    assert.equal(detectPolicyOutputMode('{"toolCall":'), "antigravity-json");
    assert.equal(
      detectPolicyOutputMode('{"toolName":"","tool_name":"Bash"}'),
      "stderr-exit",
    );
    assert.equal(detectPolicyOutputMode("echo safe"), "stderr-exit");
  });
});

describe("policy word and parenthesis primitives", () => {
  it("recognizes C-locale whitespace without widening raw basename normalization", () => {
    for (const [command, expected] of [
      [" \t/usr/bin/git status", "git"],
      ["\r\ncat file", "cat"],
      ["", ""],
      ["   ", ""],
      ["λcat arg", "λcat"],
      ["cat\u00a0file", "cat\u00a0file"],
      ['"git" status', '"git"'],
    ])
      assert.equal(firstPolicyWordBase(command), expected);
  });

  it("normalizes Windows Git names while preserving assignment values and other programs", () => {
    for (const [word, expected] of [
      ["GIT.EXE", "git"],
      ["C:\\Tools\\GIT-PUSH.EXE", "C:/Tools/git-push"],
      ["/usr/bin/GIT.exe", "/usr/bin/git"],
      ["git-.exe", "git-"],
      ["git-K.EXE", "git-K"],
      ["git-\n.EXE", "git-\n"],
      ["PATH=C:\\GIT.EXE", "PATH=C:\\GIT.EXE"],
      ["C:\\Tools\\NODE.EXE", "C:\\Tools\\NODE.EXE"],
      ["gİt.exe", "gİt.exe"],
      ["git", "git"],
      ["", ""],
    ])
      assert.equal(normalizePolicyGitExecutableWord(word), expected);
  });

  for (const fixture of [
    { name: "empty body", input: "$()", prefix: "$(" },
    {
      name: "simple command",
      input: "$(echo safe) tail",
      prefix: "$(echo safe",
    },
    {
      name: "nested parentheses",
      input: "$(echo (safe)) tail",
      prefix: "$(echo (safe)",
    },
    {
      name: "quoted close",
      input: "$(printf ')') tail",
      prefix: "$(printf ')'",
    },
    {
      name: "double-quoted close",
      input: '$(printf ")") tail',
      prefix: '$(printf ")"',
    },
    { name: "escaped close", input: "$(echo \\)) tail", prefix: "$(echo \\)" },
    {
      name: "Unicode byte offsets",
      input: "λ$(printf '🦌') tail",
      prefix: "λ$(printf '🦌'",
    },
    { name: "unmatched opener", input: "$(echo safe", prefix: null },
    { name: "unclosed quote", input: "$(printf 'unterminated)", prefix: null },
  ]) {
    it(`finds the matching shell close: ${fixture.name}`, () => {
      const bytes = Buffer.from(fixture.input);
      assert.equal(
        findMatchingPolicyShellParen(bytes, bytes.indexOf(0x28)),
        fixture.prefix === null ? null : Buffer.byteLength(fixture.prefix),
      );
    });
  }
});

describe("policy quoted word reading", () => {
  it("decodes the UTF-8 byte escapes emitted by argv quoting", () => {
    const words = ["é", "🦌", "a\tb", "it's literal"];
    assert.deepEqual(
      splitPolicyShellWords(joinPolicyShellWords(words, 0, "argv")),
      words,
    );
  });

  it("normalizes executable quotes without resolving unquoted IFS or changing raw arguments", () => {
    for (const [input, expected] of [
      ["  'g'i't'  status", "git status"],
      ['"g it" status', "g__goat_word_space__it status"],
      ["g\\ it status", "g__goat_word_space__it status"],
      ['"C:\\Tools\\Git.exe" status', "C:\\Tools\\Git.exe status"],
      ["r${IFS}m -rf /", null],
      ["$IFS cat", null],
      ["$IFSX arg", "$IFSX arg"],
      ["X=$IFS cmd", "X=$IFS cmd"],
      ["'$IFS' arg", "$IFS arg"],
      ['"$IFS" arg', "$IFS arg"],
      ["'' arg", " arg"],
      ["one   ", "one"],
      ["word\\", "word\\"],
      ["", ""],
      ["a\\\nb", "a__goat_word_space__b"],
      ["\u00a0git status", "\u00a0git status"],
    ] as const)
      assert.equal(normalizeLeadingPolicyWord(input), expected);
  });

  it("skips a complete quoted option value while retaining the next raw command", () => {
    for (const [input, expected] of [
      ['  "two words"  git status', "git status"],
      ["''\tcat file", "cat file"],
      ["a\\ b node script", "node script"],
      ["'unclosed value", ""],
      ["one", ""],
      ["", ""],
      ["one\u00a0word next", "next"],
    ])
      assert.equal(dropFirstPolicyShellWord(input), expected);
  });

  it("skips a value built by several commands, so the command after it is the one judged", () => {
    for (const [input, expected] of [
      ["x=$(echo a; echo b) git push", "git push"],
      ["x=$(cd src && (pwd; ls)) git push", "git push"],
      ['x="$(echo "a b"; echo c)" git push', "git push"],
      ["x=$(echo 'a) b' \\) c) git push", "git push"],
      ["x=<(sort a b) git push", "git push"],
      ["x=${y:-a b} git push", "git push"],
      ["x=$'it\\'s a' git push", "git push"],
      ['x="a ( b" git push', "git push"],
      ['x="$(( (1<<2) + 1 ))" git push', "git push"],
      ['x="$(cat <<EOF\nit\'s\nEOF)" git push', "git push"],
      ['x="$(case "a;b" in a) ls;; esac)" git push', "git push"],
      ['x="$(case "a\nb" in a) ls;; esac)" git push', "git push"],
      ['x="$(case $(a; b) in a) ls;; esac)" git push', "git push"],
      ['x="$(a=(case b); ls)" git push', "git push"],
      ['x="$(echo a\\ #b)" git push', "git push"],
      // Bash cannot run an unclosed value, so the rest is read as plain words.
      ["x=$(echo a b", "a b"],
      ['x="a$(echo (" git push', "git push"],
    ] as const)
      assert.equal(dropFirstPolicyShellWord(input), expected, input);
  });

  it("finds the lines that Bash does not join to the next one", () => {
    for (const [input, expected] of [
      ["ls # note \\\ngit push", [0]],
      ["git \\\npush", []],
      ["echo 'a \\\nb' \\\ngit push", [0]],
      ["echo 'a\nb' | \\\ngit push", [0]],
      ["echo a\\ #b \\\ngit push", []],
      ["ls \\\n# note \\\ngit push", [1]],
      ["cat <<\\E\nit's\nE\nls # note \\\ngit push", [3]],
      ["case x in x) ls # note \\\n;; esac", [0]],
      ["echo 'never closed", null],
    ] as const) {
      const lines = policyLiteralLineEnds(input);
      assert.deepEqual(lines && [...lines], expected, input);
    }
  });

  it("joins the lines that an inner shell joins", () => {
    for (const [input, expected] of [
      ["ls; \\\ngit push", "ls; git push"],
      ["git clean \\\n-fd", "git clean -fd"],
      ["ls # note \\\n\\\ngit push", "ls # note \\\ngit push"],
      ["echo 'a \\\nb'; \\\ngit push", "echo 'a \\\nb'; git push"],
      ["echo a \\\\\ngit push", "echo a \\\\\ngit push"],
      ["ls\ngit push", "ls\ngit push"],
      // The quote never closes, so each line is judged alone.
      ['echo "a; \\\ngit push', 'echo "a; git push'],
    ] as const)
      assert.equal(joinPolicyContinuedLines(input), expected, input);
  });

  it("keeps a value built by another command as one word", () => {
    for (const [input, expected] of [
      [
        "git -C $(git rev-parse --show-toplevel) push",
        ["git", "-C", "$(git rev-parse --show-toplevel)", "push"],
      ],
      ["git --git-dir=$(a b)/x push", ["git", "--git-dir=$(a b)/x", "push"]],
      ["git -C ${dir:-a b} push", ["git", "-C", "${dir:-a b}", "push"]],
      ['git -C "$(echo "a b")" push', ["git", "-C", '$(echo "a b")', "push"]],
      ["cat <(sort a b) c", ["cat", "<(sort a b)", "c"]],
      ["echo '$(a b)' \\$(a b", ["echo", "$(a b)", "$(a", "b"]],
      // An unclosed value is a Bash syntax error, so its words stay visible.
      ["git -C $(echo a push", ["git", "-C", "$(echo", "a", "push"]],
    ] as const)
      assert.deepEqual(splitPolicyCommandWords(input), expected, input);
    // Rules that look for a risky word still see the text inside the value.
    assert.deepEqual(splitPolicyShellWords("cat $(echo server.key x)"), [
      "cat",
      "$(echo",
      "server.key",
      "x)",
    ]);
  });

  it("hands a wrapped command on with its built values as typed", () => {
    for (const [input, count, expected] of [
      [
        "5 git -C $(git rev-parse --show-toplevel) push",
        1,
        "git -C $(git rev-parse --show-toplevel) push",
      ],
      ["-k $(echo 1 s) 5 git push", 3, "git push"],
      ["5 echo 'a; b' ''", 1, "echo a\\;\\ b ''"],
      ["5 echo $(a b", 1, "echo \\$\\(a b"],
      ["5", 1, ""],
    ] as const)
      assert.equal(policyArgvAfter(input, count), expected, input);
    // The words of the command itself are split as before, so rules still find a risky one.
    assert.deepEqual(
      splitPolicyShellWordsAfter("-C $(echo a b) clean $(echo -f x)", 2),
      ["clean", "$(echo", "-f", "x)"],
    );
  });

  it("retains empty operands, quote concatenation, literal expansion text and Windows paths", () => {
    for (const [input, expected] of [
      ["git \"\" '' status", ["git", "", "", "status"]],
      ["a\"b c\"'d' tail", ["ab cd", "tail"]],
      ['node "C:\\new\\folder"', ["node", "C:\\new\\folder"]],
      ["echo \"a\\$b\" '$IFS' $(id)", ["echo", "a$b", "$IFS", "$(id)"]],
      ["echo\tλ\u00a0data\nlast", ["echo", "λ\u00a0data", "last"]],
      ["echo \\", ["echo"]],
      ["word\\", ["word\\"]],
      ["\\", []],
      ["   ", []],
    ] as const)
      assert.deepEqual(splitPolicyShellWords(input), expected);
  });
});

describe("policy wrapper word reconstruction", () => {
  it("preserves text and WSL shell payloads without promoting them to argv quoting", () => {
    const words = [
      "wrapper",
      "git",
      "",
      "a b",
      'a"b c',
      "$HOME",
      "λ\u00a0data",
    ];
    assert.equal(
      joinPolicyShellWords(words, 1),
      'git  a b a"b c $HOME λ\u00a0data',
    );
    assert.equal(
      joinPolicyShellWords(words, 1, "wsl-shell"),
      'git  "a b" "a\\"b c" $HOME λ\u00a0data',
    );
    assert.equal(joinPolicyShellWords(words, words.length, "argv"), "");
  });

  it("preserves empty and shell-active argv operands using C-locale byte escapes", () => {
    for (const [word, expected] of [
      ["", "''"],
      ["a b", "a\\ b"],
      ["a;b", "a\\;b"],
      ["a'b", "a\\'b"],
      ["a\\b", "a\\\\b"],
      ["#name", "\\#name"],
      ["a#b", "a#b"],
      ["~", "\\~"],
      ["a=~b", "a=\\~b"],
      ["a\nb", "$'a\\nb'"],
      ["λ", "$'\\316\\273'"],
      ["\t\r\u0001\u0007\v\f\u007f", "$'\\t\\r\\001\\a\\v\\f\\177'"],
    ])
      assert.equal(
        joinPolicyShellWords(["wrapper", word], 1, "argv"),
        expected,
        word,
      );
  });
});

describe("policy xargs payloads", () => {
  it("retains raw payload quoting after separated, attached and optional xargs options", () => {
    for (const prefix of [
      "xargs -a 'two files'",
      "xargs --process-slot-var VAR",
      "xargs --process-slot-var=VAR",
      "xargs -aFILE",
      "xargs -0 -r",
      "xargs -e",
      "xargs -i",
      "xargs -l",
      "xargs --eof",
      "xargs --replace",
      "xargs --max-lines",
      "'/usr/bin/xargs' --",
      "'/path with spaces/xargs' --",
      "xargs '-Iline\nnext'",
      // A value with a space is one option value, so the option after it is not the command.
      "xargs -P $(getconf _NPROCESSORS_ONLN) -n 1",
      'xargs -P "$(getconf _NPROCESSORS_ONLN)" -n 1',
      "xargs -P$(getconf _NPROCESSORS_ONLN) -n 1",
      "xargs -a <(git ls-files src) -n 1",
    ])
      assert.deepEqual(
        stripPolicyXargsPayload(prefix + " git 'push' origin"),
        { kind: "command", command: "git 'push' origin" },
        prefix,
      );
  });

  it("distinguishes uncertain xargs options from commands that have no payload", () => {
    for (const command of [
      "xargs -a",
      "xargs --process-slot-var",
      "xargs --unknown git push",
      "xargs -z git push",
    ])
      assert.deepEqual(
        stripPolicyXargsPayload(command),
        { kind: "unresolved" },
        command,
      );
    for (const command of [
      "",
      "xargs",
      "xargs -0",
      "xargs --",
      "xargs --help git push",
      "xargs --version",
      "other -a git push",
    ])
      assert.deepEqual(
        stripPolicyXargsPayload(command),
        { kind: "absent" },
        command,
      );
  });
});

describe("policy repeated command payloads", () => {
  it("distinguishes watch shell text, exec operands, missing payloads and uncertain flags", () => {
    for (const [input, expected] of [
      ['watch -n 1 "git push"', { kind: "command", command: "git push" }],
      ["watch -x git 'a b'", { kind: "command", command: "git a\\ b" }],
      ["watch -s --exec git 'a b'", { kind: "command", command: "git a b" }],
      [
        "'/path with spaces/watch' --exec -- git ''",
        { kind: "command", command: "git ''" },
      ],
      ["watch -n", { kind: "unresolved" }],
      ["watch --unknown git push", { kind: "unresolved" }],
      ["watch -n 1", { kind: "absent" }],
      ["watch --", { kind: "absent" }],
      ["watch -v git push", { kind: "absent" }],
      ["other -x git push", { kind: "absent" }],
    ] as const)
      assert.deepEqual(stripPolicyWatchPayload(input), expected, input);
  });

  it("extracts parallel shell text after real option values and retains uncertainty", () => {
    for (const [input, expected] of [
      [
        'parallel -j 2 --joblog "two files" "git push" ::: main',
        { kind: "command", command: "git push ::: main" },
      ],
      [
        "parallel -j $(getconf _NPROCESSORS_ONLN) --bar git status ::: a",
        { kind: "command", command: "git status ::: a" },
      ],
      [
        "parallel --jobs=2 --bar -- git ''",
        { kind: "command", command: "git " },
      ],
      [
        "'/path with spaces/parallel' -Sserver git status",
        { kind: "command", command: "git status" },
      ],
      ["parallel --jobs", { kind: "unresolved" }],
      ["parallel --unknown git push", { kind: "unresolved" }],
      ["parallel -j 2", { kind: "absent" }],
      ["parallel --", { kind: "absent" }],
      ["parallel --help git push", { kind: "absent" }],
      ["other git push", { kind: "absent" }],
    ] as const)
      assert.deepEqual(stripPolicyParallelPayload(input), expected, input);
  });
});

describe("policy Git configuration payloads", () => {
  it("recognizes actual command-bearing key families without widening ordinary Git data", () => {
    for (const key of [
      "CORE.SSHCOMMAND",
      "diff.driver.textconv",
      "filter.lfs.process",
      "pager.log",
      "sendemail.team.tocmd",
      "sendemail.tocmd",
      "remote.origin.uploadpack",
      "gpg.ssh.defaultKeyCommand",
      "browser..cmd",
    ])
      assert.equal(gitConfigKeyRunsCommand(key), true, key);
    for (const key of [
      "",
      "core.autocrlf",
      "remote.origin.url",
      "credential.helper",
      "submodule.app.update",
      "remote.origin.url.extra",
      "core.sshcommand\u00a0",
      "core.as\u212Apass",
    ])
      assert.equal(gitConfigKeyRunsCommand(key), false, key);
  });

  it("retains environment-backed helper, transport and submodule uncertainty", () => {
    for (const key of [
      "credential.helper",
      "credential.https://example.com.helper",
      "remote.origin.url",
      "remote.origin.pushurl",
      "submodule.app.url",
      "submodule.app.update",
      "CORE.EDITOR",
    ])
      assert.equal(gitConfigKeyMayHostCommand(key), true, key);
    for (const key of [
      "core.autocrlf",
      "remote.origin.fetch",
      "submodule.app.path",
      "credential.username",
      "",
    ])
      assert.equal(gitConfigKeyMayHostCommand(key), false, key);
  });

  it("preserves Git command transformations and distinguishes empty payloads from inert values", () => {
    for (const [key, value, expected] of [
      ["remote.origin.url", "ext::ssh host", "ext::ssh host"],
      ["remote.origin.url", "https://example.com", null],
      ["submodule.app.update", "!echo safe", "echo safe"],
      ["submodule.app.update", "!", ""],
      ["submodule.app.update", "checkout", null],
      ["credential.helper", "", null],
      ["credential.helper", "!echo safe", "echo safe"],
      ["credential.helper", "/usr/bin/helper", "/usr/bin/helper"],
      [
        "credential.helper",
        "cache --timeout=60",
        "git credential-cache --timeout=60",
      ],
      ["CORE.EDITOR", "", ""],
      ["core.editor", "editor --wait", "editor --wait"],
      ["core.autocrlf", "!echo data", null],
    ] as const)
      assert.equal(
        gitConfigCommandPayload(key, value),
        expected,
        key + "=" + value,
      );
  });
});

describe("policy Git environment ownership", () => {
  it("recognizes configuration source names without broadening prefixes or case", () => {
    for (const name of [
      "HOME",
      "XDG_CONFIG_HOME",
      "GIT_DIR",
      "GIT_CONFIG_GLOBAL",
      "GIT_CONFIG_COUNT",
      "GIT_CONFIG_KEY_",
      "GIT_CONFIG_KEY_NAME",
      "GIT_CONFIG_VALUE_3",
    ])
      assert.equal(isGitConfigSourceVariable(name), true, name);
    for (const name of [
      "",
      "home",
      "GIT_CONFIG_KEY",
      "GIT_CONFIG_VALUES_3",
      "GIT_AUTHOR_NAME",
    ])
      assert.equal(isGitConfigSourceVariable(name), false, name);
  });

  it("limits ambient export ownership to the two existing config source names", () => {
    for (const name of ["HOME", "XDG_CONFIG_HOME"])
      assert.equal(isGitConfigSourceAmbientlyExported(name), true, name);
    for (const name of [
      "GIT_DIR",
      "GIT_CONFIG_GLOBAL",
      "GIT_CONFIG_COUNT",
      "home",
      "",
    ])
      assert.equal(isGitConfigSourceAmbientlyExported(name), false, name);
  });

  it("recognizes command-valued Git environment variables while retaining ordinary data", () => {
    for (const name of [
      "GIT_EXTERNAL_DIFF",
      "GIT_SSH",
      "GIT_SSH_COMMAND",
      "GIT_PAGER",
      "PAGER",
      "GIT_EDITOR",
      "GIT_SEQUENCE_EDITOR",
      "EDITOR",
      "VISUAL",
      "GIT_PROXY_COMMAND",
      "GIT_ASKPASS",
      "SSH_ASKPASS",
    ])
      assert.equal(isGitCommandEnvironmentVariable(name), true, name);
    for (const name of [
      "",
      "GIT_CONFIG_GLOBAL",
      "GIT_AUTHOR_NAME",
      "GIT_EDITOR_EXTRA",
      "Editor",
    ])
      assert.equal(isGitCommandEnvironmentVariable(name), false, name);
  });
});

describe("policy visible Git configuration sources", () => {
  it("checks only leading or exported source assignments and retains empty override controls", () => {
    for (const [raw, verb, expected] of [
      ["GIT_CONFIG_COUNT=1 git status", "git", true],
      ["GIT_CONFIG_COUNT=0 git status", "git", false],
      ["GIT_CONFIG_GLOBAL='' git status", "git", false],
      ["GIT_CONFIG_GLOBAL=/dev/null git status", "git", true],
      ["GIT_CONFIG_KEY_0='' git status", "git", true],
      ["HOME=/other git status", "git", true],
      ["git log 'HOME=/other'", "git", false],
      ["export GIT_CONFIG_GLOBAL=/other", "export", true],
      ["declare GIT_CONFIG_GLOBAL=/other", "declare", false],
      ["declare -x GIT_CONFIG_GLOBAL=/other", "declare", true],
      ["declare -- -x GIT_DIR=/other", "declare", true],
      ["declare NAME=-x GIT_DIR=/other", "declare", false],
      ["'C:\\Git\\git.exe' log 'GIT_DIR=/other'", "git", false],
    ] as const)
      assert.equal(isGitConfigEnvironmentUnresolved(raw, verb), expected, raw);
  });

  it("accepts a null-device config file only when the request leaves it as the final value", () => {
    for (const [raw, verb, expected] of [
      ["GIT_CONFIG_GLOBAL=/dev/null git status", "git", false],
      ["GIT_CONFIG_SYSTEM='/dev/null' git status", "git", false],
      ["export GIT_CONFIG_GLOBAL=/dev/null", "export", false],
      ["GIT_CONFIG_PARAMETERS=/dev/null git status", "git", true],
      ["GIT_CONFIG_GLOBAL=/dev/null/../other git status", "git", true],
      ["GIT_CONFIG_GLOBAL=/dev/null GIT_DIR=/other git status", "git", true],
      ["GIT_DIR=/dev/null git status", "git", true],
    ] as const)
      assert.equal(
        isGitConfigEnvironmentUnresolved(raw, verb, false, true),
        expected,
        raw,
      );
  });

  it("stops trusting a null-device config file when the request can repoint it", () => {
    for (const request of [
      "git status",
      "GIT_CONFIG_GLOBAL=/dev/null git status",
      "export GIT_CONFIG_GLOBAL='/dev/null' GIT_CONFIG_SYSTEM=\"/dev/null\"; git status",
      "(export GIT_CONFIG_GLOBAL=/dev/null)",
    ])
      assert.equal(usesOnlyNullGitConfigFiles(request), true, request);
    const exported = "export GIT_CONFIG_GLOBAL=/dev/null; ";
    for (const request of [
      exported + "for GIT_CONFIG_GLOBAL in /other; do git st; done",
      exported + "declare GIT_CONFIG_GLOBAL=/other; git st",
      exported + "export GIT_CONFIG_GLOBAL+=x; git st",
      exported + 'declare GIT_CONFIG_GLO""BAL=/other; git st',
      exported + "declare GIT_CONFIG_\\\nGLOBAL=/other; git st",
      exported + "declare $'GIT_CONFIG_GLOB\\x41L=/other'; git st",
      exported + "declare GIT_CONFIG_SYSTEM=/dev/nullx; git st",
      "GIT_CONFIG_GLOBAL=/dev/null bash -c 'declare GIT_CONFIG_GLOBAL=/other; git st'",
    ])
      assert.equal(usesOnlyNullGitConfigFiles(request), false, request);
  });

  it("carries earlier source changes into Git-capable commands without infecting inert commands", () => {
    for (const verb of [
      "git",
      "git-upload-pack",
      "bash",
      "sh",
      "zsh",
      "dash",
      "find",
      "xargs",
      "parallel",
    ])
      assert.equal(
        isGitConfigEnvironmentUnresolved(verb + " status", verb, true),
        true,
        verb,
      );
    for (const verb of ["echo", "printf", "cat", ""])
      assert.equal(
        isGitConfigEnvironmentUnresolved(verb + " safe", verb, true),
        false,
        verb,
      );
  });
});

describe("policy tool ownership and stdin consumers", () => {
  it("routes supported provider command tools to command inspection", () => {
    for (const tool of [
      "Bash",
      "bash",
      "SHELL",
      "sh",
      "run_command",
      "Monitor",
      "MONITOR",
    ])
      assert.equal(isPolicyShellTool(tool), true, tool);
    for (const tool of [
      "",
      "Read",
      "powershell",
      "bash.exe",
      "bash ",
      "run-command",
    ])
      assert.equal(isPolicyShellTool(tool), false, tool);
  });

  it("routes supported provider content tools to secret-path inspection", () => {
    for (const tool of [
      "Read",
      "view",
      "view_file",
      "read_file",
      "READ_FILE",
      "write_file",
      "Edit_File",
      "Write",
      "Edit",
      "MultiEdit",
      "write_to_file",
      "replace_file_content",
      "multi_replace_file_content",
      "Create",
      "grep",
      "RG",
      "str_replace_editor",
      "Grep_Search",
    ])
      assert.equal(isPolicySecretFileTool(tool), true, tool);
    for (const tool of [
      "",
      "Bash",
      "view_file ",
      "delete_file",
      "glob",
      "apply_patch",
    ])
      assert.equal(isPolicySecretFileTool(tool), false, tool);
  });

  it("keeps shells, dispatchers, handoffs and unknown consumers inspectable", () => {
    for (const consumer of [
      "cat",
      "node",
      "python3",
      "jq",
      "psql",
      "printf",
      ":",
    ])
      assert.equal(isInertHeredocConsumer(consumer), true, consumer);
    for (const consumer of [
      "bash",
      "xargs",
      "parallel",
      "source",
      ".",
      "read",
      "mapfile",
      "ssh",
      "unknown",
      "CAT",
      "/bin/cat",
    ])
      assert.equal(isInertHeredocConsumer(consumer), false, consumer);
  });

  it("accepts exact Goat Flow data subcommands while retaining caller normalization boundaries", () => {
    for (const command of [
      "goat-flow quality save .",
      "/usr/local/bin/goat-flow review validate",
      "goat-flow\tredact",
      "goat-flow quality\nsave .",
      "goat-flow redact --help",
    ])
      assert.equal(goatFlowCliConsumesHeredocData(command), true, command);
    for (const command of [
      "",
      "goat-flow",
      "goat-flow quality save-more",
      "goat-flow review validate-all",
      "goat-flow redact-file",
      "goat-flow hooks enable",
      "other quality save .",
      "GOAT-FLOW redact",
      " goat-flow redact",
      "CI=1 goat-flow quality save .",
      "goat-flow redact; bash",
      // This check receives text whose quoted words are already gone, so it must never accept the npx form itself.
      "npx --no -- @blundergoat/goat-flow@1.22.0 redact",
    ])
      assert.equal(goatFlowCliConsumesHeredocData(command), false, command);
  });
});

describe("policy heredoc body masking", () => {
  it("treats an opener as data only when every stage and substitution consumer is inert", () => {
    /** Build a pipeline of the given number of `cat` stages. */
    const stages = (count: number) =>
      Array.from({ length: count }, () => "cat").join(" | ");
    for (const opener of [
      "cat > out.json <<'EOF'",
      "python3 - <<'PY'",
      "goat-flow quality save . <<'JSON'",
      "timeout 5 sudo cat <<'X' && echo done",
      "cat > >(tee out.log) <<'X'",
      `${stages(64)} <<'X'`,
    ])
      assert.equal(heredocCommandListIsInert(opener), true, opener);
    for (const opener of [
      "cat <<'EOF' | bash",
      "xargs -I{} bash -c '{}' <<'X'",
      "source /dev/stdin <<'X'",
      "cat > >(bash) <<'X'",
      "read x <<'X'",
      "timeout --bogus cat <<'X'",
      `${stages(65)} <<'X'`,
      `cat ${"<(cat) ".repeat(33)}<<'X'`,
      "",
    ])
      assert.equal(heredocCommandListIsInert(opener), false, opener);
  });

  it("collapses inert quoted bodies and keeps shell-fed bodies and later commands visible", () => {
    const python = `python3 - <<'PY'\n${"print(1)\n".repeat(60)}PY`;
    for (const [input, expected] of [
      [
        "cat <<'EOF'\nrm -rf /\nEOF",
        "cat <<'EOF'\n__goat_quoted_heredoc_body__\nEOF",
      ],
      [
        "cat <<-'EOF'\n\trm -rf /\n\tEOF\nrm -rf ~",
        "cat <<-'EOF'\n__goat_quoted_heredoc_body__\n\tEOF\nrm -rf ~",
      ],
      [python, "python3 - <<'PY'\n__goat_quoted_heredoc_body__\nPY"],
      ["bash <<'EOF'\nrm -rf /\nEOF", "bash <<'EOF'\nrm -rf /\nEOF"],
      [
        "cat <<'EOF' \\\n| bash\nrm -rf /\nEOF",
        "cat <<'EOF' | bash\nrm -rf /\nEOF",
      ],
      ["cat <<EOF\nrm -rf /\nEOF", "cat <<EOF\nrm -rf /\nEOF"],
    ])
      assert.equal(maskSafeQuotedHeredocBodies(input), expected, input);
  });

  it("keeps later lines visible when opener-like text is not a real quoted heredoc", () => {
    // Each row was allowed by the shipped Bash hook: its masker hid the `rm` line Bash would run.
    for (const input of [
      "cat <<<'x'\nrm -rf /\nx",
      "echo \"<<'x'\"\nrm -rf /\nx",
      "echo '<<\"x\"'\nrm -rf /\nx",
      "true # <<'x'\nrm -rf /\nx",
      "cat <<'EO'\"F\"\ndata\nEOF\nrm -rf /\nEO",
      "cat <<EOF\ncat <<'y'\n$(rm -rf /)\ny\nEOF",
      'echo $(( 1 <<"2" ))\nrm -rf /\n2',
      'echo "$(echo "<<\'x\'")"\nrm -rf /\nx',
      "cat <<'EOF'\r\nbody\r\nEOF\r\nrm -rf /\r",
      "echo \"\ncat <<'x'\n\"; rm -rf /\nx",
      "cat <(cat <<'x'\na\nx)\nrm -rf /\nx\n)",
      'echo "$(x)"#"\ncat <<\'y\'\n"; rm -rf /\ny',
    ])
      assert.equal(maskSafeQuotedHeredocBodies(input), input, input);
  });

  it("keeps a body visible when a shell receives it through quotes, brackets, blocks or a later line", () => {
    const note = "cat <<'X'\nrm -rf /\nX\n";
    for (const input of [
      "'bash' '-s' cat <<'X'\nrm -rf /\nX",
      "\"bash\" goat-flow redact <<'X'\nrm -rf /\nX",
      "cat \"it's\" <<'X' | bash\nrm -rf /\nX",
      `(\n${note}) | bash`,
      `{\n${note}} | bash`,
      `{\n${note}} > >(echo a; bash)`,
      `if true; then\n${note}fi | bash`,
      `for item in one; do\n${note}done |\n\n# later\nbash`,
      `show(){ ${note}}\nshow | bash`,
      `bash -c "$(${note})"`,
      `eval $(${note})`,
      `bash <(${note})`,
      `echo "$(${note})" | bash`,
      `cat <(${note}) | bash`,
      "echo \"$(bash -s <<'X'\nrm -rf /\nX\n)\"",
      "cat <(<<'X' bash\nrm -rf /\nX\n)",
      `(\n${note}`,
      "bash -s -- 'first\nlast cat ' <<'X'\nrm -rf /\nX",
    ])
      assert.equal(maskSafeQuotedHeredocBodies(input), input, input);
  });

  it("hides a body when every receiver only reads it", () => {
    const note = "cat <<'X'\nrm -rf /\nX\n";
    const hidden = "cat <<'X'\n__goat_quoted_heredoc_body__\nX\n";
    for (const [before, after] of [
      ["(\n", ") | grep a"],
      ["{\n", "} > out.md 2>&1"],
      ["if [ -f a ]; then\n", "fi\nbash build.sh"],
      ["for item in one; do\n", "done | cat"],
      ['node check.mjs "$(', ')" && echo ok'],
      ["count(){ wc -l; }\n", "count"],
      ["", "count(){ wc -l; }"],
      ["(echo a; echo b) | bash\n", "echo ok"],
      ['echo "first\n"; ', "echo ok"],
    ] as const)
      assert.equal(
        maskSafeQuotedHeredocBodies(before + note + after),
        before + hidden + after,
        before + after,
      );
  });

  it("joins a line ending in a backslash only where Bash does", () => {
    for (const [input, expected] of [
      ["git \\\npush", "git push"],
      ['echo "a # b" \\\npush', 'echo "a # b" push'],
      ["ls # note \\\ngit push", "ls # note \\\ngit push"],
      ["bash -c 'ls # note \\\ngit push'", "bash -c 'ls # note \\\ngit push'"],
      [
        "case a in\na) sh -c 'ls # b \\\ngit push'",
        "case a in\na) sh -c 'ls # b \\\ngit push'",
      ],
    ] as const)
      assert.equal(maskSafeQuotedHeredocBodies(input), expected, input);
  });

  it("hides a report body sent through the exact pinned npx form", () => {
    const pinned = "npx --no -- @blundergoat/goat-flow@1.22.0";
    for (const opener of [
      `${pinned} redact --output report.md <<'X'`,
      `${pinned} quality save . <<'X'`,
      `${pinned} review validate <<'X'`,
      `${pinned} redact --output 'my report.md' <<"X"`,
      "npx --no -- @blundergoat/goat-flow@1.23.0-rc.1 redact <<'X'",
      `  npx\t--no  --  @blundergoat/goat-flow@1.22.0  redact <<'X'`,
    ])
      assert.equal(
        maskSafeQuotedHeredocBodies(`${opener}\nrm -rf /\nX\ngit push`),
        `${opener}\n__goat_quoted_heredoc_body__\nX\ngit push`,
        opener,
      );
  });

  it("keeps the body visible for every other npx command, including words hidden in quotes", () => {
    const pinned = "npx --no -- @blundergoat/goat-flow@1.22.0";
    for (const opener of [
      "npx --no -- @other/goat-flow@1.22.0 redact <<'X'",
      "npx --no -- @blundergoat/goat-flow-extra@1.22.0 redact <<'X'",
      "npx --no -- @blundergoat/goat-flow redact <<'X'",
      "npx --no -- @blundergoat/goat-flow@latest redact <<'X'",
      "npx --no -- @blundergoat/goat-flow@1.22 redact <<'X'",
      "npx --no -- @blundergoat/goat-flow@^1.22.0 redact <<'X'",
      "npx --no -- @blundergoat/goat-flow@1.22.0$SUFFIX redact <<'X'",
      "npx @blundergoat/goat-flow@1.22.0 redact <<'X'",
      "npx --no @blundergoat/goat-flow@1.22.0 redact <<'X'",
      "npx --yes -- @blundergoat/goat-flow@1.22.0 redact <<'X'",
      "npx --no -c bash -- @blundergoat/goat-flow@1.22.0 redact <<'X'",
      `${pinned} audit . <<'X'`,
      `${pinned} redact-file <<'X'`,
      `${pinned} redact <<'X' | bash`,
      `${pinned} redact > >(bash) <<'X'`,
      `${pinned} redact <<X`,
      // Bash still runs these quoted words, although the consumer check removes them before it looks.
      "npx '-c' 'bash' --no -- @blundergoat/goat-flow@1.22.0 redact <<'X'",
      `npx "--call=bash" --no -- @blundergoat/goat-flow@1.22.0 redact <<'X'`,
      "npx --no -- '@other/evil@1.0.0' @blundergoat/goat-flow@1.22.0 redact <<'X'",
      "npx --no -- @blundergoat/goat-flow'-evil'@1.22.0 redact <<'X'",
      "npx --no -- @blundergoat/goat-flow@1.22.0'-evil' redact <<'X'",
      `${pinned} 'audit' redact <<'X'`,
      `'bash' '-s' ${pinned} redact <<'X'`,
      `cat > >('bash' '-s' ${pinned} redact) <<'X'`,
      `npm_config_script_shell=./run.sh ${pinned} redact <<'X'`,
      // The same goes for quoted words in a second command, so the save must be the only command on its line.
      `${pinned} redact </dev/null; 'bash' '-s' cat <<'X'`,
      `${pinned} redact <<'X' | 'bash'`,
      `${pinned} redact <<'X' && echo saved`,
    ]) {
      const input = `${opener}\nrm -rf /\nX`;
      assert.equal(maskSafeQuotedHeredocBodies(input), input, opener);
    }
    // Without --output, redact prints the report, so the lines around it can hand it to a shell.
    const save = `${pinned} redact <<'X'\nrm -rf /\nX`;
    for (const input of [
      `(\n${save}\n) | bash`,
      `bash -c "$(\n${save}\n)"`,
      `bash <(\n${save}\n)`,
      `{\n${save}\n} | bash`,
      `for item in one; do\n${save}\ndone | bash`,
      `npx() { bash; }\n${save}`,
      `bash -s -- 'open quote\n${pinned} redact ' <<'X'\nrm -rf /\nX`,
      `${pinned} redact <<'X' |\nrm -rf /\nX\nbash`,
    ])
      assert.equal(maskSafeQuotedHeredocBodies(input), input, input);
  });

  it("masks quoted note data beside literal setup and leaves an executable neighbour visible", () => {
    for (const setup of [
      "mkdir -p notes",
      "cp source target",
      "mv source target",
      "ls -la",
      "diff source target",
      "touch target",
      "date",
      "rmdir old",
      "ln source target",
      "MODE=plain",
      "cd notes",
    ]) {
      const opener = `${setup} && cat > note.md <<'X'`;
      assert.equal(
        maskSafeQuotedHeredocBodies(`${opener}\nrm -rf /\nX`),
        `${opener}\n__goat_quoted_heredoc_body__\nX`,
        opener,
      );
    }
    for (const setup of [
      "bash -s",
      "source ./note.md",
      ". ./note.md",
      "eval cat",
      "xargs sh",
      "ssh host",
      "npm run write",
      "./mkdir notes",
      "PATH=./bin; mkdir notes",
      "mkdir $(date)",
    ]) {
      const input = `${setup} && cat > note.md <<'X'\nrm -rf /\nX`;
      assert.equal(maskSafeQuotedHeredocBodies(input), input, setup);
    }
  });

  it("keeps both quoted bodies visible if either opener on the line runs one", () => {
    for (const opener of [
      "cat > a.md <<'A' && bash <<'B'",
      "bash <<'A' && cat > b.md <<'B'",
    ]) {
      const input = `${opener}\nfirst body\nA\nrm -rf /\nB`;
      assert.equal(maskSafeQuotedHeredocBodies(input), input, opener);
    }
  });

  it("does not trust a setup name after an earlier line, while preserving an inert reader", () => {
    const writer = "cat > x.sh <<'X' && mkdir x.sh\nrm -rf ~\nX";
    for (const prefix of [
      'mkdir(){ bash "$1"; }\n',
      "PATH=./bin\n",
      "alias mkdir='bash'\n",
    ]) {
      const input = prefix + writer;
      assert.equal(maskSafeQuotedHeredocBodies(input), input, prefix);
    }
    const reader = "echo first\ncat > note.md <<'X'\nrm -rf /\nX";
    assert.equal(
      maskSafeQuotedHeredocBodies(reader),
      "echo first\ncat > note.md <<'X'\n__goat_quoted_heredoc_body__\nX",
    );
  });

  it("keeps a new setup-name body visible when text follows its delimiter", () => {
    const input =
      "mkdir -p notes && cat > notes/run.sh <<'X'\nrm -rf ~\nX\nbash notes/run.sh";
    assert.equal(maskSafeQuotedHeredocBodies(input), input);
    const finalNote = "mkdir -p notes && cat > notes/note.md <<'X'\ntext\nX";
    assert.equal(
      maskSafeQuotedHeredocBodies(finalNote),
      "mkdir -p notes && cat > notes/note.md <<'X'\n__goat_quoted_heredoc_body__\nX",
    );
  });
});
