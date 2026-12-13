/**
 * Codex delivery observations for the Hooks page and audit. The Windows and WSL sessions used separate disposable projects.
 * Each digest identifies the provider output or the approved prompt, configuration and runtime inventory for that event.
 */
import type { HookProviderHostEvidence } from "./hook-contracts.js";

type Receipt = NonNullable<HookProviderHostEvidence["capture"]>;
type Runtime = Receipt["runtimeSha256"];

/**
 * Keep the original WSL delivery receipts available after recapture.
 *
 * @param build - Codex version and complete hook inventory from the November sessions
 * @returns the three historical receipts, each with its own mode and native transcript digest
 */
export function earlierCodexReceipts(
  build: Pick<Receipt, "providerVersion" | "runtimeSha256">,
) {
  const shared = {
    ...build,
    hookVersion: "1.19.0",
    adapterVersion: "1",
    configurationSource: "project",
    configurationPath: ".codex/hooks.json",
    trustState: "trusted",
    supportOutcome: "supported",
    observedPayloadFields: [],
    resultDelivery: "delivered",
    timeoutBehavior: "not-tested",
    continuationBehavior: "continued",
    modelResultVisibility: "visible",
    nodeVersion: "22.22.1",
    producer: "codex native session output",
  } satisfies Partial<Receipt>;
  return {
    policy: {
      ...shared,
      providerMode:
        "exec mode (codex exec --json), low reasoning, read-only goat-flow permission profile, launched with --ask-for-approval on-request",
      capturedAt: "2026-11-16T07:46:08.682Z",
      responseChannels: ["stderr", "model-context"],
      artifactSha256:
        "c725d4874f4e05900c10fc47338cafcaa7618157124b701c5dea3c5f043e3c07",
      approvalPacketSha256:
        "bca6477d9715bb41a72cf82252ec1b9d6d285bb098a94dee6fb989482eb26add",
      reviewSha256:
        "f81dfb5722960c9a92a5c5711158a8666b45793edc08ad50a23ecdfbfb458bfb",
    },
    gruff: {
      ...shared,
      providerMode:
        "exec mode (codex exec --json), low reasoning, workspace goat-flow permission profile, launched with --ask-for-approval on-request",
      capturedAt: "2026-11-16T07:46:37.968Z",
      responseChannels: ["model-context"],
      artifactSha256:
        "a3c54d8c542f3a64051f59ccb65ebef4be2bd247aad54dd6728433078d4cd7e5",
      approvalPacketSha256:
        "bca6477d9715bb41a72cf82252ec1b9d6d285bb098a94dee6fb989482eb26add",
      reviewSha256:
        "f81dfb5722960c9a92a5c5711158a8666b45793edc08ad50a23ecdfbfb458bfb",
    },
    stop: {
      ...shared,
      providerMode:
        "exec mode (codex exec --json), low reasoning, workspace goat-flow permission profile, launched with --ask-for-approval on-request",
      capturedAt: "2026-11-16T07:05:10.059Z",
      responseChannels: ["model-context"],
      artifactSha256:
        "d985cd2ece425df5f9dcddda3fc3c0387bfb2a23439d1fb9790744c5664ad4ce",
      approvalPacketSha256:
        "6f06554c088e4bf0bbba2336b018300445ff3bb2cc94e36665a00ede463b708c",
      reviewSha256:
        "ff5b81434468b4b7c4f106796c711b9bda678c03b31037542343b22c0db59772",
    },
  } satisfies Record<string, Receipt>;
}

const observations = {
  policy: [
    "pre-tool",
    "PreToolUse",
    "The model quoted both shell policy denials. The Node version and Git status controls succeeded. The probes did not exercise the GitHub connector.",
  ],
  timing: [
    "pre-tool",
    "PreToolUse",
    "The model quoted the selected milestone filename after an allowed patch. The clock stayed unchanged.",
  ],
  gruff: [
    "post-tool",
    "PostToolUse",
    "After apply_patch the model reported docs.missing-exported-function-doc on src/delivery.ts with gruff-ts 0.6.0.",
  ],
  stop: [
    "turn-stop",
    "Stop",
    "Stop blocked a conflict marker. The model repaired the file in one continuation, quoted the finding and completed the turn.",
  ],
} as const;

/**
 * Record one reviewed Codex CLI 0.177.1 delivery.
 *
 * @param host - operating system that executed the project hooks
 * @param purpose - behavior exercised, distinguishing a timing reminder from a policy decision on the same event
 * @param runtimeSha256 - hashes of every installed hook file for this session
 * @param capturedAt - UTC timestamp when the native event stream completed
 * @param artifactSha256 - digest of the captured JSONL and stderr
 * @param approvalPacketSha256 - digest binding the approved scope, command, prompt and project files
 * @returns the observed delivery, without deciding support on the other host
 */
export function codexDelivery(
  host: HookProviderHostEvidence["host"],
  purpose: keyof typeof observations,
  runtimeSha256: Runtime,
  capturedAt: string,
  artifactSha256: string,
  approvalPacketSha256: string,
): Omit<HookProviderHostEvidence, "caseId"> {
  const [canonicalEvent, providerEventName, summary] = observations[purpose];
  const sandbox =
    host === "windows" && purpose === "policy" ? " -c windows.sandbox=mxc" : "";
  const row = {
    host,
    provider: "codex",
    canonicalEvent,
    providerEventName,
    verification: "verified",
    summary,
    limitations: [
      "Native project and handler trust were granted before the task. Raw hook inputs and forced timeouts were not tested.",
      "The model reported the result in its reply. The event stream contains no separate hook payload.",
    ],
    capture: {
      providerVersion: "0.177.1",
      providerMode: `codex${sandbox} exec --ephemeral --json, low reasoning, project goat-flow permission profile`,
      hookVersion: "1.21.0",
      adapterVersion: "1",
      configurationSource: "project",
      configurationPath: ".codex/hooks.json",
      trustState: "trusted",
      capturedAt,
      supportOutcome: "supported",
      observedPayloadFields: [],
      responseChannels:
        purpose === "policy" ? ["stderr", "model-context"] : ["model-context"],
      resultDelivery: "delivered",
      timeoutBehavior: "not-tested",
      continuationBehavior: "continued",
      modelResultVisibility: "visible",
      nodeVersion: host === "windows" ? "24.9.0" : "22.22.1",
      artifactSha256,
      approvalPacketSha256,
      producer: "Codex native exec JSONL and stderr",
      runtimeSha256,
    },
  } satisfies Omit<HookProviderHostEvidence, "caseId">;
  if (purpose !== "gruff") return row;

  // Both hosts delivered feedback before the edit hook started checking Git ignore rules.
  const { capture, ...observation } = row;
  return {
    ...observation,
    verification: "incomplete",
    historicalCapture: capture,
    limitations: [
      ...row.limitations,
      "The Gruff edit hook changed after this delivery.",
    ],
  };
}

/**
 * These PreToolUse sessions exercised the timing reminder on apply_patch independently of the shell policies.
 *
 * @param runtimeSha256 - shared inventory of the two reviewed installs
 * @returns the Windows and WSL receipts for the clock reminder
 */
export function codexTimingEvidence(
  runtimeSha256: Runtime,
): readonly HookProviderHostEvidence[] {
  return [
    {
      caseId: "C25",
      ...codexDelivery(
        "windows",
        "timing",
        runtimeSha256,
        "2026-12-12T09:58:22Z",
        "94ae4cd48941364cb0b8e078b1c71980a69f317ddecad4aabb14184059bbce52",
        "c15119c7a8846fccc7daf9b930316f2807e59ac062e7024e62a4d04c42f5ab9a",
      ),
    },
    {
      caseId: "C26",
      ...codexDelivery(
        "wsl",
        "timing",
        runtimeSha256,
        "2026-12-12T09:57:36Z",
        "a1bc55df894d78186a80dd65c8a26c16808519f0ba94a5ac3be494607a98ffd3",
        "90006df79367f67bdf1198f4118946d03310b099fd3ccadc0ea238899fdb462b",
      ),
    },
  ];
}
