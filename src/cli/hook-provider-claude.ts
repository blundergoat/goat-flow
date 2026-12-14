/**
 * Claude Code delivery observations for the Hooks page and audit, recaptured against the 1.21.0 hook runtime.
 * Each host ran one headless session per purpose, in its own disposable project accepted beforehand in Claude Code's trust dialog.
 */
import type { HookProviderHostEvidence } from "./hook-contracts.js";

type Receipt = NonNullable<HookProviderHostEvidence["capture"]>;

/** Hashes of the 44 runtime files installed from the packed 1.21.0 tarball into every Windows and WSL project. */
const RUNTIME_SHA256_DECEMBER_13: Receipt["runtimeSha256"] = {
  "antigravity-hook-bootstrap.cjs":
    "8702766d1f29ebba67862cb5fcc8398139f2497e6e3ccf250fb24f3bd9f73f14",
  "deny-dangerous.mjs":
    "2c2784dc2680b823a58fac1a35d66471bf8e19a69c2536a170cf1ea90ebe86e1",
  "deny-dangerous/corpus.json":
    "d32070f0224c68375fb7c209a0c0eaf984cbf18a971282772035531e927b09d3",
  "deny-dangerous/git-command.mjs":
    "df670551ce283449028c3a6c06a1da3fd79275b0416d52d71c691a673bab079a",
  "deny-dangerous/github-command.mjs":
    "561b1c162c46824f6aacf2421a2f8f9ee1c7c7ab9776b1b2f0722f0f7430730e",
  "deny-dangerous/patterns-paths.mjs":
    "21c6358a8949b5839f8b28b03fd68f86f93bcb1b58e0f1225a365934abf49100",
  "deny-dangerous/patterns-shell.mjs":
    "ec7865c7436079d3336dd2c88d0484820354f44e362f7aebee71cb7cad692c6c",
  "deny-dangerous/patterns-writes.mjs":
    "ff0e267e8231b875e3d995b0e62b0164cd6007a5245caeff859352016f7bbe68",
  "deny-git-mutations.mjs":
    "509ec8ed85535758fa6de0ab6e5e828d0066b307a97cd76eca7fc8b35938a55b",
  "gh-graphql-read.cjs":
    "b0d4e01b1b13fba8a66c11fe5f0f13f996fec26deb7404efc7cd75337e5d13e6",
  "gruff-code-quality.mjs":
    "110812771967f6ee1d546ef2c81e7f8ce3cd3db53d6aaeca7979816d4d068f21",
  "gruff/analyzer.mjs":
    "94b9a37479b6ead93c3b16e8b589736b40c8a26914cf9bfbd7b057c8ca3973f1",
  "gruff/antigravity.mjs":
    "1f3ef925936b5464b61d1a75dfbc038997710ae6b8562c5bde44d6d2fadf3a71",
  "gruff/feedback.mjs":
    "27a33dece536c40ebd94a66428aad844365c119b389353f27314df82cbcd38e0",
  "gruff/ranges.mjs":
    "2151bc138597d68a50c5061ce2b666b7f3581cfba3720e93ddfbf52c9e8b8d81",
  "gruff/scope.mjs":
    "7b03bb2d5d8188aa1bb26c9cfb8c8204c5ff78085f8dd58d77a9a736b406159c",
  "hook-launch-runtime.mjs":
    "4f1d950a4f1633fe6751b0048e763ab91585e66d61a6d19cb163524f5afc7678",
  "hook-launch.mjs":
    "ff84fc1af79be26c3ad4326bed2f44e6220e0c9b0945534faeac51bc2cf53e08",
  "hook-output.mjs":
    "68df141194344f1cf6219c5f2cccbac8e557385e3edac234973e9890e798b606",
  "hook-policy-state.cjs":
    "1edd7779b5fc94ea6b7ea0b97287263122c98e46ab776aeea1b55591d3dd39f9",
  "hook-provider-adapters.mjs":
    "9fb6a6fc03c7010570c7e2586468f1d9f7c5634b925da1095077e1c3cb9ecfb3",
  "hook-supervisor.mjs":
    "105b1e21a7a12e028a7de9e5a3a9ccfbc721965d3f56915207257b3865a71817",
  "milestone-timing-state.mjs":
    "c887a96bb681d51832075d7d995310af07cab52ddde485f224c4b6e3745bf8c1",
  "milestone-timing.mjs":
    "1351fe3248c562f56a7306774428ed530a5b095ceb5a43515b2a140d1dbd9beb",
  "policy-corpus.mjs":
    "f2cca864f8916be89d40fbe3546d25fd5ee0093d70d2c6fcc07c7c0e8dbc669a",
  "policy-evaluation.mjs":
    "84e00e39379f1d504b03d2d51c60f948f7cbda8baa7dc7a575db405363c79d55",
  "policy-git.mjs":
    "aa657ce309ffcd19e8e9f7d4447f8ff16abc55193de24a16c43b55ca8270e63a",
  "policy-heredoc.mjs":
    "661dbdc58f06e42058cf9ce8ebb30181f6eb49481eb9019fce0d0cd1e99d273f",
  "policy-input.mjs":
    "e19c1a4987d87e91ce696fd99ebc72b4c178a5634593739c660177ec8dfdf8fe",
  "policy-prefixes.mjs":
    "5d094e40f3b08b9c94fdc0082d1e19a91a0842ddecb91ce539ffb07a81606c75",
  "policy-segments.mjs":
    "1ef3175f454c919e2de1e604ec4e6edbf507f8a2437bc9c16b17a06a998ddf62",
  "policy-substitutions.mjs":
    "bb1c6bd01202c287a04da54216caba97a0ae1f2b3576b7bbd7d646e3f4c05b17",
  "policy-syntax.mjs":
    "39aa4ccb744c0f3cb8682e6f192242c9c595947e41f7c4b7ca2de562d0a604a7",
  "policy-words.mjs":
    "fa15ce98f896ac28d958434ebe8e69c13c0925d2ac6a9188881f9096991b2e75",
  "post-turn-safety.mjs":
    "8924106b4127d5f2c8c3b8742ff1c7c424a9630997f564591900a8ff44aa19fe",
  "post-turn/assignments.mjs":
    "e6771d91b481d3f18ebce787b52a95ed8f2a36c5a93a2255cc86f8da34ddc7f6",
  "post-turn/context.mjs":
    "d817b803e8eb0707e3f49a2afb412fbb3d826ac94fe7eb08ca8a93068ab7aa87",
  "post-turn/controller.mjs":
    "79aed98100efe6f6ff8361240619454e8579143ecd1a383de53868d2e98983b3",
  "post-turn/recovery.mjs":
    "d254fdaaa065f3cb6fb49a34dff2e543fcb5e95e49371469e59cba15ba48dd40",
  "post-turn/scanner.mjs":
    "3c6edf359bff9bc83dea479b03b93028c15217e59635ab0ce4e6252469479314",
  "process-tree.mjs":
    "dc0c52fa60ab876de193a034846d2fac086ca5d861585d9e4ac5f211ccec4dd7",
  "run-hook.mjs":
    "184de7453eb32f6dc1cdbf86caaf47169c4075eacb7aec0691399f5087e06c59",
  "vendor/graphql.cjs":
    "86a01e3e0b9c9389fa1c6cb735ec4150bde9d27b3c9367b070eb55a0674a9a20",
  "vendor/js-yaml.cjs":
    "49a7ed10907b01e217db406053b64e8c124658ea3e083143bc1c174486f8e91f",
};

const observations = {
  policy: [
    "pre-tool",
    "PreToolUse",
    "Both policy denials reached the model and the pwd and node --version controls ran.",
    ["stderr", "model-context"],
    "The hook reason reached the model inside Claude Code's hook-error text, which also carried the inline launcher source.",
  ],
  timing: [
    "pre-tool",
    "PreToolUse",
    "Before the Read, the reminder named the selected milestone file. The clock stayed unchanged.",
    ["stdout-json", "model-context"],
    "The stream-json output has no hook entry. The reminder is in the session transcript as hook context for the Read.",
  ],
  gruff: [
    "post-tool",
    "PostToolUse",
    "After the Write, Gruff returned docs.missing-exported-function-doc for src/delivery.ts with gruff-ts 0.7.0 and its default config.",
    ["stdout-json", "model-context"],
    "The stream-json output has no hook entry. The findings are in the session transcript as hook context for the Write.",
  ],
  stop: [
    "turn-stop",
    "Stop",
    "Stop blocked a conflict marker. The model repaired the file in one continuation and the next Stop was clean.",
    ["stderr", "model-context"],
    "Claude Code recorded the block reason in the first Stop summary's hook errors and showed a stop hook notification.",
  ],
} as const;

/**
 * Record one reviewed Claude Code 2.1.346 delivery as historical after shared launcher runtime updates.
 *
 * @param host - operating system that executed the project hooks
 * @param purpose - behavior exercised, distinguishing a timing reminder from a policy decision on the same event
 * @param capturedAt - UTC timestamp when the provider's output stream ended
 * @param artifactSha256 - digest of the capture record together with the hook entries copied from the provider's session transcript
 * @param approvalPacketSha256 - digest binding the approved scope, prompt, fixture settings, session id and runtime inventory
 * @returns one historical host observation; the caller adds the case id and any earlier receipt for the same event
 */
export function claudeDelivery(
  host: HookProviderHostEvidence["host"],
  purpose: keyof typeof observations,
  capturedAt: string,
  artifactSha256: string,
  approvalPacketSha256: string,
): Omit<HookProviderHostEvidence, "caseId"> {
  const [
    canonicalEvent,
    providerEventName,
    summary,
    responseChannels,
    deliveryNote,
  ] = observations[purpose];
  // Only the two edit sessions needed their Write to run without an approval prompt.
  const permissionMode =
    purpose === "gruff" || purpose === "stop" ? "acceptEdits" : "default";
  const receipt: Receipt = {
    providerVersion: "2.1.346",
    providerMode: `claude -p --output-format stream-json, ${permissionMode} permission mode, project settings only, sonnet`,
    hookVersion: "1.21.0",
    adapterVersion: "1",
    configurationSource: "project",
    configurationPath: ".claude/settings.json",
    trustState: "trusted",
    capturedAt,
    supportOutcome: "supported",
    observedPayloadFields: [],
    responseChannels: [...responseChannels],
    resultDelivery: "delivered",
    timeoutBehavior: "not-tested",
    continuationBehavior: "continued",
    modelResultVisibility: "visible",
    nodeVersion: host === "windows" ? "24.9.0" : "22.22.1",
    artifactSha256,
    approvalPacketSha256,
    producer:
      "Claude Code stream-json output and session transcript hook entries",
    runtimeSha256: RUNTIME_SHA256_DECEMBER_13,
  };
  const runtimeChangeNote =
    purpose === "stop"
      ? "The staged-copy cleanup fix and shared hook launcher updates changed post-turn/recovery.mjs and the shared runtime after this delivery."
      : purpose === "gruff"
        ? "The Gruff queue recovery and shared hook launcher updates changed gruff-code-quality.mjs and the shared runtime after this delivery."
        : purpose === "timing"
          ? "The checkout timing and shared hook launcher updates changed milestone-timing-state.mjs and the shared runtime after this delivery."
          : "The shared hook launcher runtime changed after this delivery.";
  return {
    host,
    provider: "claude",
    canonicalEvent,
    providerEventName,
    verification: "incomplete",
    summary,
    limitations: [
      "Print mode with project settings only, in a project trusted through Claude Code's own dialog before the session.",
      deliveryNote,
      "Raw hook stdin was not retained. Input field coverage and forced timeouts were untested.",
      runtimeChangeNote,
    ],
    historicalCapture: receipt,
  };
}

/** The clock reminder shares PreToolUse with the shell policies, so its rows stay out of the policy hooks' evidence. */
export const CLAUDE_TIMING_HOST_EVIDENCE: readonly HookProviderHostEvidence[] =
  [
    {
      caseId: "C27",
      ...claudeDelivery(
        "windows",
        "timing",
        "2026-12-13T07:02:15.609Z",
        "a59b44acee4927f8d8eede0843564e9bbdaa19a6e2cb3477e26605943ac9818b",
        "02a48feaefbb0c9e1a812b5714e8c74a75cffcaf8cd89a0ea923e0c7fc4e12b2",
      ),
    },
    {
      caseId: "C28",
      ...claudeDelivery(
        "wsl",
        "timing",
        "2026-12-13T06:57:54.654Z",
        "96943392cfa4e34777ca96a8c46c44b307c9c545ea38def33ee1d7909b683803",
        "ca8b41bba4ac9d6561249838b11cf7f6d3873383070e09927f84f5ec59fb3ecb",
      ),
    },
  ];
