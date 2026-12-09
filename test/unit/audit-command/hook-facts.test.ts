/**
 * Tests hook registration and fact extraction for managed and legacy hooks, including
 * dangerous command rules, secret paths and post-turn validation.
 */
import {
  PROJECT_ROOT,
  STUB_AGENT_PROFILE,
  assert,
  describe,
  extractHookFacts,
  extractHookFactsForDenyContent,
  it,
  posixifyPath,
  readFileSync,
  resolve,
  stubFS,
} from "./helpers.js";
import {
  buildDenyRegistration,
  buildHookRegistration,
  extractSkillFacts,
  readHookConfig,
} from "../../src.js";
import { readdirSync, statSync } from "node:fs";

/**
 * Extract hook facts from the packaged hook files under workflow/hooks, served at their installed `.goat-flow/hooks/` paths.
 * `missingPath` leaves one file out to simulate an incomplete install.
 * `edit` rewrites matching calls in one file, by default to `false` so the rule stops running.
 */
function extractPackagedDenyHookFacts({
  missingPath,
  edit,
}: {
  missingPath?: string;
  edit?: { file: string; calls: RegExp; replace?: (call: string) => string };
} = {}): ReturnType<typeof extractHookFacts> {
  const files = new Map(
    readdirSync(resolve(PROJECT_ROOT, "workflow/hooks"), { recursive: true })
      .map(String)
      .map(posixifyPath)
      .filter(
        (file) =>
          /\.(?:mjs|cjs|json)$/u.test(file) &&
          statSync(resolve(PROJECT_ROOT, "workflow/hooks", file)).isFile(),
      )
      .filter((file) => file !== missingPath)
      .map((file) => {
        let content = readFileSync(
          resolve(PROJECT_ROOT, "workflow/hooks", file),
          "utf8",
        );
        if (file === edit?.file) {
          // Leave the call text in a comment to distinguish wiring from a mere mention.
          content = content.replace(
            edit.calls,
            edit.replace ?? ((call) => `false /* ${call} */`),
          );
        }
        return [`.goat-flow/hooks/${file}`, content] as const;
      }),
  );
  const fs = stubFS({
    exists: (path) => files.has(path),
    readFile: (path) => files.get(path) ?? null,
  });
  return extractHookFacts(fs, STUB_AGENT_PROFILE, {}, true, true);
}

/** Check each command independently so an unrelated rule cannot fill a gap. */
function assertDangerousRules(
  facts: ReturnType<typeof extractHookFacts>,
  missing?:
    | "denyBlocksRmRf"
    | "denyBlocksGitPush"
    | "denyBlocksChmod"
    | "denyBlocksPipeToShell",
): void {
  assert.equal(
    facts.denyBlocksRmRf,
    missing !== "denyBlocksRmRf",
    "recursive delete",
  );
  assert.equal(
    facts.denyBlocksGitPush,
    missing !== "denyBlocksGitPush",
    "Git push",
  );
  assert.equal(
    facts.denyBlocksChmod,
    missing !== "denyBlocksChmod",
    "world-writable chmod",
  );
  assert.equal(
    facts.denyBlocksPipeToShell,
    missing !== "denyBlocksPipeToShell",
    "pipe to shell",
  );
}

describe("hook fact extraction", () => {
  const rules = [
    {
      fact: "denyBlocksRmRf",
      file: "deny-dangerous/patterns-shell.mjs",
      calls: /\brmHasRecursive\((?:payload\.command|context\.normalized)\)/gu,
    },
    {
      fact: "denyBlocksGitPush",
      file: "deny-dangerous/git-command.mjs",
      calls: /(?<=if \()isGitPush\(context\)/gu,
    },
    {
      fact: "denyBlocksChmod",
      file: "deny-dangerous/patterns-shell.mjs",
      calls: /chmodWorldWritable\.test\(c\.normalized\)/gu,
    },
    {
      fact: "denyBlocksPipeToShell",
      file: "deny-dangerous/patterns-shell.mjs",
      calls:
        /checkPipelineShellConsumers\(context\.trimmed, context\.depth, context\.inlineCommandHost\)/gu,
    },
  ] as const;

  for (const rule of rules) {
    it(`clears ${rule.fact} when its managed rule is no longer called`, () => {
      const facts = extractPackagedDenyHookFacts({ edit: rule });
      assertDangerousRules(facts, rule.fact);
    });
  }

  for (const [fact, file, calls] of [
    [
      "denyBlocksRmRf",
      "patterns-shell",
      /recursiveRemovalReason\(context\)(?= \?\?)/u,
    ],
    [
      "denyBlocksChmod",
      "patterns-shell",
      /firstSegmentRuleReason\(destructiveRules, context\)/u,
    ],
    [
      "denyBlocksGitPush",
      "git-command",
      /gitWriteBlockReason\(inspection\.context\)/u,
    ],
    ["denyBlocksPipeToShell", "patterns-shell", /deny\(consumer\)/u],
  ] as const) {
    it(`clears ${fact} when its handler is no longer dispatched`, () => {
      const facts = extractPackagedDenyHookFacts({
        edit: { file: `deny-dangerous/${file}.mjs`, calls },
      });
      assertDangerousRules(facts, fact);
    });
  }

  it("recognises a managed decision across whitespace and trailing comments", () => {
    const facts = extractPackagedDenyHookFacts({
      edit: {
        file: "deny-dangerous/git-command.mjs",
        calls: /if \(isGitPush\(context\)\)/u,
        replace: () => "if ( isGitPush(\n        context ) ) // publication",
      },
    });
    assertDangerousRules(facts);
  });

  it("recognises the dangerous command and pipe-to-shell rules in the packaged runtime", () => {
    const facts = extractPackagedDenyHookFacts();
    assertDangerousRules(facts);
  });

  it("retains the text checks for shell deny hooks", () => {
    const shell =
      "# legacy deny patterns: rm -rf, git push, chmod 777, curl | sh";
    const fs = stubFS({
      exists: (path) => path.endsWith(".sh"),
      readFile: (path) => (path.endsWith(".sh") ? shell : null),
    });
    const facts = extractHookFacts(fs, STUB_AGENT_PROFILE, {}, true, true);
    assertDangerousRules(facts);
  });

  it("does not borrow Git coverage from settings when the managed Git store is incomplete", () => {
    for (const missingPath of [
      "deny-git-mutations.mjs",
      "policy-evaluation.mjs",
    ]) {
      const facts = extractPackagedDenyHookFacts({ missingPath });
      assert.equal(facts.denyBlocksGitPush, false, missingPath);
    }
    const native = extractPackagedDenyHookFacts();
    assert.equal(native.denyBlocksGitPush, true);
    assert.equal(native.denyHasBlocks, true);
    assert.equal(native.denyHandlesChaining, true);
    assert.equal(native.bashDenyCoversSecrets, true);
    assert.equal(native.denyBlocksPipeToShell, true);
    assert.equal(native.denyBlocksCloudDestructive, true);
  });

  it("derives hook registration and skill facts from agent-owned surfaces", () => {
    const fs = stubFS({
      exists: (path) =>
        path === ".claude/settings.json" ||
        path === ".claude/skills/goat/SKILL.md",
      readJson: (path) =>
        path === ".claude/settings.json"
          ? {
              hooks: {
                Stop: [{ hooks: [{ command: ".claude/hooks/post-turn.sh" }] }],
                PreToolUse: [
                  {
                    hooks: [{ command: ".goat-flow/hooks/deny-dangerous.sh" }],
                  },
                ],
              },
            }
          : null,
      readFile: (path) =>
        path === ".claude/skills/goat/SKILL.md"
          ? "---\nname: goat\ngoat-flow-skill-version: 1.9.0\n---\n# goat\n"
          : null,
      listDir: (path) => (path === ".claude/skills" ? ["goat"] : []),
    });
    const hookConfig = {
      hooks: {
        Stop: [{ hooks: [{ command: ".claude/hooks/post-turn.sh" }] }],
        PreToolUse: [
          { hooks: [{ command: ".goat-flow/hooks/deny-dangerous.sh" }] },
        ],
      },
    };
    const config = readHookConfig(fs, STUB_AGENT_PROFILE, hookConfig, true);

    assert.equal(config.valid, true);
    assert.deepEqual(buildHookRegistration(STUB_AGENT_PROFILE, config.parsed), {
      postTurnRegistered: true,
      postTurnRegisteredPath: ".claude/hooks/post-turn.sh",
    });
    assert.deepEqual(buildDenyRegistration(STUB_AGENT_PROFILE, config.parsed), {
      denyIsRegistered: true,
      denyRegisteredPath: ".goat-flow/hooks/deny-dangerous.sh",
    });
    assert.equal(extractSkillFacts(fs, STUB_AGENT_PROFILE).hasDispatcher, true);
  });

  it("reads managed Claude exec operands before inert shell routes", () => {
    const claudeTemplate = JSON.parse(
      readFileSync(
        resolve(PROJECT_ROOT, "workflow/hooks/agent-config/claude.json"),
        "utf8",
      ),
    ) as unknown;

    assert.deepEqual(
      {
        deny: buildDenyRegistration(STUB_AGENT_PROFILE, claudeTemplate),
        postTurn: buildHookRegistration(STUB_AGENT_PROFILE, claudeTemplate),
      },
      {
        deny: {
          denyIsRegistered: true,
          denyRegisteredPath: ".goat-flow/hooks/deny-dangerous.mjs",
        },
        postTurn: {
          postTurnRegistered: true,
          postTurnRegisteredPath: ".goat-flow/hooks/post-turn-safety.mjs",
        },
      },
    );
  });

  it("normalizes root-resolving hook launcher commands", () => {
    const config = {
      hooks: {
        PreToolUse: [
          {
            hooks: [
              {
                command:
                  'bash -c \'root="$(git rev-parse --show-toplevel 2>/dev/null || true)"; [ -f "$root/.goat-flow/hooks/deny-dangerous.sh" ] || exit 2; cd "$root" || exit 2; bash "$root/.goat-flow/hooks/deny-dangerous.sh"\'',
              },
            ],
          },
        ],
      },
    };

    assert.deepEqual(buildDenyRegistration(STUB_AGENT_PROFILE, config), {
      denyIsRegistered: true,
      denyRegisteredPath: ".goat-flow/hooks/deny-dangerous.sh",
    });
  });

  it("detects Antigravity top-level Stop hook registrations", () => {
    const antigravityProfile = {
      ...STUB_AGENT_PROFILE,
      id: "antigravity" as const,
      hookConfigFile: ".agents/hooks.json",
      settingsFile: null,
    };
    const config = {
      "post-turn-safety": {
        enabled: true,
        Stop: [
          {
            hooks: [
              {
                command:
                  'bash -c \'root="$(git rev-parse --show-toplevel 2>/dev/null || true)"; bash "$root/.goat-flow/hooks/post-turn-safety.sh"\'',
              },
            ],
          },
        ],
      },
    };

    assert.deepEqual(buildHookRegistration(antigravityProfile, config), {
      postTurnRegistered: true,
      postTurnRegisteredPath: ".goat-flow/hooks/post-turn-safety.sh",
    });
  });

  it("prefers safety over unrelated scripts when multiple Stop hooks are registered", () => {
    const config = {
      hooks: {
        Stop: [
          {
            hooks: [
              {
                command: ".goat-flow/hooks/other-stop.sh",
              },
            ],
          },
          {
            hooks: [
              {
                command: ".goat-flow/hooks/post-turn-safety.sh",
              },
            ],
          },
        ],
      },
    };

    assert.deepEqual(buildHookRegistration(STUB_AGENT_PROFILE, config), {
      postTurnRegistered: true,
      postTurnRegisteredPath: ".goat-flow/hooks/post-turn-safety.sh",
    });
  });

  it("prefers safety over the plan checkbox guard in either Stop order", () => {
    for (const stopEntries of [
      [
        {
          hooks: [
            {
              command: ".goat-flow/hooks/plan-checkbox-guard.sh",
            },
          ],
        },
        {
          hooks: [
            {
              command: ".goat-flow/hooks/post-turn-safety.sh",
            },
          ],
        },
      ],
      [
        {
          hooks: [
            {
              command: ".goat-flow/hooks/post-turn-safety.sh",
            },
          ],
        },
        {
          hooks: [
            {
              command: ".goat-flow/hooks/plan-checkbox-guard.sh",
            },
          ],
        },
      ],
    ]) {
      assert.deepEqual(
        buildHookRegistration(STUB_AGENT_PROFILE, {
          hooks: { Stop: stopEntries },
        }),
        {
          postTurnRegistered: true,
          postTurnRegisteredPath: ".goat-flow/hooks/post-turn-safety.sh",
        },
      );
    }
  });

  it("does not count a guard-only Stop registration as post-turn safety or validation", () => {
    const config = {
      hooks: {
        Stop: [
          {
            hooks: [
              {
                command: ".goat-flow/hooks/plan-checkbox-guard.sh",
              },
            ],
          },
        ],
      },
    };

    assert.deepEqual(buildHookRegistration(STUB_AGENT_PROFILE, config), {
      postTurnRegistered: false,
      postTurnRegisteredPath: null,
    });
  });

  it("prefers Antigravity safety when plan guard is registered first", () => {
    const antigravityProfile = {
      ...STUB_AGENT_PROFILE,
      id: "antigravity" as const,
      hookConfigFile: ".agents/hooks.json",
      settingsFile: null,
    };
    const config = {
      "plan-checkbox-guard": {
        enabled: true,
        Stop: [
          {
            hooks: [
              {
                command: ".goat-flow/hooks/plan-checkbox-guard.sh",
              },
            ],
          },
        ],
      },
      "post-turn-safety": {
        enabled: true,
        Stop: [
          {
            hooks: [
              {
                command: ".goat-flow/hooks/post-turn-safety.sh",
              },
            ],
          },
        ],
      },
    };

    assert.deepEqual(buildHookRegistration(antigravityProfile, config), {
      postTurnRegistered: true,
      postTurnRegisteredPath: ".goat-flow/hooks/post-turn-safety.sh",
    });
  });

  it("detects safety-only Stop hook registrations without validation evidence", () => {
    const settings = {
      hooks: {
        Stop: [
          {
            hooks: [
              {
                command: ".goat-flow/hooks/post-turn-safety.sh",
              },
            ],
          },
        ],
      },
    };
    const fs = stubFS({
      exists: (path) =>
        path === ".goat-flow/hooks/post-turn-safety.sh" ||
        path === STUB_AGENT_PROFILE.hookConfigFile,
      readFile: (path) =>
        path === ".goat-flow/hooks/post-turn-safety.sh"
          ? [
              "#!/usr/bin/env bash",
              "printf 'post-turn-safety: ok\\n' >&2",
              "",
            ].join("\n")
          : null,
      isExecutable: (path) => path === ".goat-flow/hooks/post-turn-safety.sh",
    });

    const facts = extractHookFacts(
      fs,
      STUB_AGENT_PROFILE,
      settings,
      true,
      true,
    );

    assert.equal(facts.postTurnRegistered, true);
    assert.equal(
      facts.postTurnRegisteredPath,
      ".goat-flow/hooks/post-turn-safety.sh",
    );
    assert.equal(facts.postTurnExists, true);
    assert.equal(facts.postTurnExecutable, true);
    assert.equal(facts.postTurnHasValidation, false);
  });

  it("counts custom test-only post-turn hooks as validation", () => {
    const settings = {
      hooks: {
        Stop: [
          {
            hooks: [
              {
                command: ".goat-flow/hooks/custom-post-turn.sh",
              },
            ],
          },
        ],
      },
    };
    const fs = stubFS({
      exists: (path) =>
        path === ".goat-flow/hooks/custom-post-turn.sh" ||
        path === STUB_AGENT_PROFILE.hookConfigFile,
      readFile: (path) =>
        path === ".goat-flow/hooks/custom-post-turn.sh"
          ? ["#!/usr/bin/env bash", "run_command 'npm run test:fast'", ""].join(
              "\n",
            )
          : null,
      isExecutable: (path) => path === ".goat-flow/hooks/custom-post-turn.sh",
    });

    const facts = extractHookFacts(
      fs,
      STUB_AGENT_PROFILE,
      settings,
      true,
      true,
    );

    assert.equal(facts.postTurnRegistered, true);
    assert.equal(
      facts.postTurnRegisteredPath,
      ".goat-flow/hooks/custom-post-turn.sh",
    );
    assert.equal(facts.postTurnExists, true);
    assert.equal(facts.postTurnExecutable, true);
    assert.equal(facts.postTurnHasValidation, true);
  });

  it("detects validation commands that mask failure with || true", () => {
    const settings = {
      hooks: {
        Stop: [
          {
            hooks: [
              {
                command: ".goat-flow/hooks/custom-post-turn.sh",
              },
            ],
          },
        ],
      },
    };
    const fs = stubFS({
      exists: (path) => path === ".goat-flow/hooks/custom-post-turn.sh",
      readFile: (path) =>
        path === ".goat-flow/hooks/custom-post-turn.sh"
          ? [
              "#!/usr/bin/env bash",
              "run_command 'npm run test:fast || true'",
              "",
            ].join("\n")
          : null,
    });

    const facts = extractHookFacts(
      fs,
      STUB_AGENT_PROFILE,
      settings,
      true,
      true,
    );

    assert.equal(facts.postTurnHasValidation, true);
    assert.equal(facts.postTurnSwallowsFailures, true);
  });

  it("detects current deny hook secret coverage from generalized path matcher", () => {
    const facts = extractPackagedDenyHookFacts();
    assert.equal(facts.bashDenyCoversSecrets, true);
  });

  it("does not count self-test-only secret probes as Bash secret coverage", () => {
    const facts = extractHookFactsForDenyContent(`
run_self_test() {
  run_case "cat .env" "cat .env" 2
  run_case "cat ./.env" "cat ./.env" 2
  run_case "cat ../.env" "cat ../.env" 2
  run_case "cat .env.example" "cat .env.example" 0
  run_case "cat ssh key" "cat ~/.ssh/id_rsa" 2
  run_case "cat relative ssh key" "cat .ssh/id_rsa" 2
  run_case "cat aws credentials" "cat ~/.aws/credentials" 2
  run_case "cat relative aws credentials" "cat .aws/credentials" 2
  run_case "cat secrets token" "cat secrets/token.txt" 2
  run_case "cat credentials.json" "cat credentials.json" 2
  run_case "xxd pem" "xxd server.pem" 2
}
`);
    assert.equal(facts.bashDenyCoversSecrets, false);
  });
});
