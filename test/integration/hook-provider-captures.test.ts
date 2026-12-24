/**
 * Checks the Windows and WSL evidence the Hooks page and audit present.
 *
 * Use when delivery is recaptured or a hook runtime change makes earlier evidence stale.
 * The tests compare registry metadata and runtime hashes without launching an agent.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { describe, it } from "node:test";
import type { HookProviderHostEvidence } from "../../src/cli/hook-contracts.js";
import { HOOK_PROVIDER_HOST_EVIDENCE } from "../../src/cli/hook-provider-captures.js";
import {
  currentHookProviderSupportGate,
  earlierBuildDelivery,
  getHookSpec,
  listHookSpecs,
} from "../../src/cli/server/hooks-registry.js";

/** Moving a capture into history preserves the runtime inventory of its original release. */
const CAPTURED_RUNTIME_FILE_COUNTS = new Map([
  ["1.19.0", 41],
  ["1.21.0", 44],
]);

/**
 * Hash one shipped runtime file as it is in the working tree now.
 *
 * @param file - path relative to `workflow/hooks`, such as `post-turn/scanner.mjs`
 * @returns lowercase SHA256 of the file's current bytes
 */
function runtimeFileHash(file: string): string {
  return createHash("sha256").update(readRuntimeFile(file)).digest("hex");
}

/**
 * Read one shipped runtime file as it is in the working tree now.
 *
 * @param file - path relative to `workflow/hooks`, such as `post-turn/scanner.mjs`
 * @returns the file's current bytes
 */
function readRuntimeFile(file: string): Buffer {
  return readFileSync(join(process.cwd(), "workflow", "hooks", file));
}

/** What a comparison needs from a capture: the release it recorded and its hash for each runtime file. */
type CaptureReceipt = Pick<
  NonNullable<HookProviderHostEvidence["capture"]>,
  "hookVersion" | "runtimeSha256"
>;

/** The line a release rewrites in every stamped runtime file; the group keeps its prefix. */
const HOOK_VERSION_STAMP = /^(\/\/ goat-flow-hook-version: )[^\r\n ]+$/mu;

/**
 * Name the files a capture no longer matches (ADR-069).
 * Each file is hashed with its version stamp set to the release the capture recorded, so a release bump alone keeps a capture current.
 *
 * @param receipt - the capture's recorded release and its hash for each runtime file
 * @param files - runtime files to compare, relative to `workflow/hooks`
 * @param readFile - returns a file's current bytes; the stamp tests pass synthetic bytes
 * @returns the files whose current bytes differ from the captured ones outside the stamp line, in the order given
 */
function filesChangedSinceCapture(
  receipt: CaptureReceipt,
  files: readonly string[],
  readFile: (file: string) => Buffer = readRuntimeFile,
): string[] {
  return files.filter((file) => {
    // Latin-1 maps each byte to one character and back, so every byte outside the stamp line reaches the hash unchanged.
    const asCaptured = readFile(file)
      .toString("latin1")
      .replace(
        HOOK_VERSION_STAMP,
        (_line, prefix: string) => prefix + receipt.hookVersion,
      );
    return (
      receipt.runtimeSha256[file] !==
      createHash("sha256").update(asCaptured, "latin1").digest("hex")
    );
  });
}

/**
 * List the runtime files a hook loads, following relative specifiers from its launcher and its entry file.
 * The walk reads from, import, require, createRequire and new URL forms; a specifier built at run time is not seen.
 *
 * @param entries - files to start from, relative to `workflow/hooks`, such as the launcher and the hook entry
 * @returns paths relative to `workflow/hooks` in deterministic sorted order; never empty
 */
function loadedRuntimeFiles(entries: readonly string[]): string[] {
  const loaded = new Set<string>();
  const pending = [...entries];
  // Each newly found file is read once for its own specifiers until no unread file remains.
  while (pending.length > 0) {
    const file = pending.pop() as string;
    // A file reached through two importers is read only the first time.
    if (loaded.has(file)) continue;
    loaded.add(file);
    // Data files such as the policy corpus are loaded but hold no specifiers of their own.
    if (!/\.[cm]js$/u.test(file)) continue;
    const source = readFileSync(
      join(process.cwd(), "workflow", "hooks", file),
      "utf8",
    );
    // A quoted specifier that starts with a dot names a sibling runtime file in each of these call forms.
    for (const match of source.matchAll(
      /(?:from\s*|import\s*\(?\s*|require\s*\(\s*|\)\s*\(\s*|new URL\(\s*)["'](\.{1,2}\/[^"']+)["']/gu,
    ))
      pending.push(
        posix.normalize(posix.join(dirname(file), match[1] as string)),
      );
  }
  return [...loaded].sort();
}

/** Find the reviewed row or fail before asserting its host-specific outcome. */
function hostEvidence(
  provider: HookProviderHostEvidence["provider"],
  host: HookProviderHostEvidence["host"],
): HookProviderHostEvidence {
  const row = getHookSpec("deny-dangerous")?.providerEvidence?.[
    provider
  ]?.hostCaptures?.find((capture) => capture.host === host);
  assert.ok(row, provider + ":" + host);
  return row;
}

describe("host-specific hook provider captures", () => {
  it("retains runtime hashes for all required host captures", () => {
    const captures = listHookSpecs().flatMap((hook) =>
      Object.values(hook.providerEvidence ?? {}).flatMap(
        (evidence) => evidence.hostCaptures ?? [],
      ),
    );
    assert.deepEqual(
      [...new Set(captures.map((row) => row.caseId))].sort(),
      Array.from({ length: 28 }, (_, index) => "C" + (index + 1)).sort(),
    );
    const sha256 = /^[a-f0-9]{64}$/u;
    for (const row of captures) {
      // A verified row without its capture would pass every hash check below vacuously.
      assert.equal(
        row.capture !== undefined,
        row.verification === "verified",
        row.caseId + ": only verified rows carry current receipts",
      );
      // Every retained receipt records the runtime inventory of its own release.
      for (const key of [
        "capture",
        "historicalCapture",
        "originalCapture",
      ] as const) {
        const receipt = row[key];
        if (!receipt) continue;
        const label = `${row.caseId} ${key}`;
        assert.match(receipt.artifactSha256, sha256, label);
        assert.match(receipt.approvalPacketSha256, sha256, label);
        const hashes = Object.entries(receipt.runtimeSha256);
        assert.equal(
          hashes.length,
          CAPTURED_RUNTIME_FILE_COUNTS.get(receipt.hookVersion),
          label + ": a capture records every runtime hash",
        );
        for (const [file, hash] of hashes)
          assert.match(hash, sha256, `${label} ${file}`);
      }
    }
    // A row must match the files its own hook loads, apart from their version stamp; its other hashes stay as captured (ADR-069).
    const staleRows: string[] = [];
    for (const hook of listHookSpecs()) {
      // Rows from every provider are gathered; a hook with no provider evidence, or a provider with no host captures, adds none.
      const hookCaptures = Object.values(hook.providerEvidence ?? {}).flatMap(
        (evidence) => evidence.hostCaptures ?? [],
      );
      // Each row is checked only against its own hook's files, so a change to a file this hook does not load leaves the row valid.
      for (const row of hookCaptures) {
        // Historical receipts retain their original hashes and do not attest the current runtime.
        if (!row.capture) continue;
        // Changing any file this hook loads, beyond its version stamp, means recapturing this hook's rows.
        // Every stale row is collected, so one failure names all the rows to recapture.
        for (const file of filesChangedSinceCapture(
          row.capture,
          hook.scriptFiles,
        ))
          staleRows.push(`${row.caseId}: ${file} changed (${hook.id})`);
      }
    }
    assert.deepEqual(
      staleRows.sort(),
      [],
      "recapture the rows whose hook loads a changed runtime file",
    );
  });

  it("keeps a capture current when a release rewrote only the version stamp", () => {
    // Synthetic bytes stand in for a file captured on one release and stamped again by the next.
    const captured =
      "#!/usr/bin/env node\n// goat-flow-hook-version: 1.19.0\nexport const limit = 5;\n";
    const receipt = {
      hookVersion: "1.19.0",
      runtimeSha256: {
        "run-hook.mjs": createHash("sha256").update(captured).digest("hex"),
      },
    };
    /**
     * Compare the captured runtime with one candidate version of its single file.
     *
     * @param current - bytes the runtime file holds now
     * @returns the runtime files that differ from the capture beyond the version stamp
     */
    const changedFiles = (current: string): string[] =>
      filesChangedSinceCapture(receipt, ["run-hook.mjs"], () =>
        Buffer.from(current),
      );
    assert.deepEqual(changedFiles(captured), [], "unchanged bytes");
    assert.deepEqual(
      changedFiles(captured.replace("1.19.0", "1.20.0")),
      [],
      "stamp line only",
    );
  });

  it("stales a capture when a pinned file changes outside its version stamp", () => {
    const captured =
      "#!/usr/bin/env node\n// goat-flow-hook-version: 1.19.0\nexport const limit = 5;\n";
    const receipt = {
      hookVersion: "1.19.0",
      runtimeSha256: {
        "run-hook.mjs": createHash("sha256").update(captured).digest("hex"),
      },
    };
    const edited = captured.replace("limit = 5", "limit = 6");
    // A release bump on top of an edit must not hide the edit.
    for (const current of [edited, edited.replace("1.19.0", "1.20.0")])
      assert.deepEqual(
        filesChangedSinceCapture(receipt, ["run-hook.mjs"], () =>
          Buffer.from(current),
        ),
        ["run-hook.mjs"],
        current,
      );
  });

  it("registers every runtime file a hook entry loads", () => {
    // The per-hook rule above is only sound when a hook's registered list covers everything its launcher and entry load.
    for (const hook of listHookSpecs()) {
      // The walk starts from the shared launcher and this hook's entry, so a file only the launcher loads must be registered too.
      for (const file of loadedRuntimeFiles([
        "run-hook.mjs",
        hook.primaryScript,
      ]))
        assert.ok(
          hook.scriptFiles.includes(file),
          `${hook.id}: ${file} is loaded but not registered, so no capture would pin it`,
        );
    }
  });

  it("attaches matching captures without advancing support gates", () => {
    for (const hook of listHookSpecs()) {
      for (const [provider, evidence] of Object.entries(
        hook.providerEvidence ?? {},
      )) {
        assert.equal(
          currentHookProviderSupportGate(evidence),
          currentHookProviderSupportGate({ ...evidence, hostCaptures: [] }),
          `${hook.id} ${provider}`,
        );
        for (const row of evidence.hostCaptures ?? []) {
          const label = `${hook.id} ${provider} ${row.caseId}`;
          assert.equal(row.provider, provider, label);
          assert.equal(
            row.providerEventName.toLowerCase(),
            provider === "antigravity" && hook.id === "milestone-timing"
              ? "preinvocation"
              : hook.event.toLowerCase(),
            label,
          );
          // Only current captures must account for every runtime path the hook now loads. Historical receipts keep their original inventory.
          const runtime = row.capture?.runtimeSha256;
          const unhashedFiles = runtime
            ? hook.scriptFiles.filter((file) => !(file in runtime))
            : [];
          assert.deepEqual(unhashedFiles, [], label);
        }
      }
    }
    // Delivery on an earlier runtime must remain distinguishable from a current capture.
    const EARLIER_BUILD = [
      "incomplete",
      "provider-capture-earlier-build",
    ] as const;
    const expectedHookEvidence = [
      ["copilot", "deny-dangerous", "C7", EARLIER_BUILD],
      ["copilot", "deny-git-mutations", "C7", EARLIER_BUILD],
      ["copilot", "gruff-code-quality", "C8", EARLIER_BUILD],
      ["claude", "deny-dangerous", "C1", EARLIER_BUILD],
      ["claude", "deny-git-mutations", "C1", EARLIER_BUILD],
      ["claude", "milestone-timing", "C27", EARLIER_BUILD],
      ["claude", "milestone-timing", "C28", EARLIER_BUILD],
      ["claude", "gruff-code-quality", "C2", EARLIER_BUILD],
      ["claude", "post-turn-safety", "C3", EARLIER_BUILD],
      ["codex", "deny-dangerous", "C4", EARLIER_BUILD],
      ["codex", "deny-git-mutations", "C4", EARLIER_BUILD],
      ["codex", "milestone-timing", "C25", EARLIER_BUILD],
      ["codex", "milestone-timing", "C26", EARLIER_BUILD],
      ["codex", "gruff-code-quality", "C5", EARLIER_BUILD],
      ["codex", "post-turn-safety", "C6", EARLIER_BUILD],
      ["claude", "deny-dangerous", "C10", EARLIER_BUILD],
      ["claude", "deny-git-mutations", "C10", EARLIER_BUILD],
      ["claude", "gruff-code-quality", "C11", EARLIER_BUILD],
      ["claude", "post-turn-safety", "C12", EARLIER_BUILD],
      ["codex", "deny-dangerous", "C13", EARLIER_BUILD],
      ["codex", "deny-git-mutations", "C13", EARLIER_BUILD],
      ["codex", "gruff-code-quality", "C14", EARLIER_BUILD],
      ["codex", "post-turn-safety", "C15", EARLIER_BUILD],
      ["copilot", "deny-dangerous", "C16", EARLIER_BUILD],
      ["copilot", "deny-git-mutations", "C16", EARLIER_BUILD],
      ["copilot", "gruff-code-quality", "C17", EARLIER_BUILD],
      ["antigravity", "deny-dangerous", "C9", EARLIER_BUILD],
      ["antigravity", "deny-git-mutations", "C9", EARLIER_BUILD],
      ["antigravity", "deny-dangerous", "C18", EARLIER_BUILD],
      ["antigravity", "deny-git-mutations", "C18", EARLIER_BUILD],
      ["antigravity", "milestone-timing", "C19", EARLIER_BUILD],
      ["antigravity", "post-turn-safety", "C21", EARLIER_BUILD],
      ["antigravity", "milestone-timing", "C22", EARLIER_BUILD],
      ["antigravity", "post-turn-safety", "C24", EARLIER_BUILD],
      ["antigravity", "gruff-code-quality", "C20", EARLIER_BUILD],
      ["antigravity", "gruff-code-quality", "C23", EARLIER_BUILD],
    ] as const;
    // Check which host observation belongs to each hook so a capture for one registration cannot advance the status of another.
    for (const [
      provider,
      hookId,
      caseId,
      [verification, supportGate],
    ] of expectedHookEvidence) {
      const evidence = getHookSpec(hookId)?.providerEvidence?.[provider];
      const hostObservation = evidence?.hostCaptures?.find(
        (capture) => capture.caseId === caseId,
      );
      assert.equal(hostObservation?.verification, verification, caseId);
      assert.equal(
        evidence?.effectiveSupportGate,
        supportGate,
        `${provider}/${hookId} gate`,
      );
    }
  });

  it("keeps each reviewed support gate within its verified host delivery", () => {
    // Check each hook's status against what has been verified on the two hosts.
    for (const hook of listHookSpecs()) {
      // A hook with no recorded provider evidence has no delivery rows to check.
      for (const [provider, evidence] of Object.entries(
        hook.providerEvidence ?? {},
      )) {
        const label = `${provider}/${hook.id}`;
        // A host with no current successful capture cannot appear as verified.
        const deliveredHosts = [
          ...new Set(
            (evidence.hostCaptures ?? [])
              .filter(
                (row) =>
                  row.verification === "verified" &&
                  row.capture?.supportOutcome === "supported" &&
                  row.capture.resultDelivery === "delivered",
              )
              .map((row) => row.host),
          ),
        ].sort();
        const gate = currentHookProviderSupportGate(evidence);
        // One verified host cannot clear the provider gate for every installation.
        assert.equal(
          deliveredHosts.includes("windows") && deliveredHosts.includes("wsl"),
          gate === "scenario-unverified",
          label + ": verified delivery by host",
        );
      }
    }
  });

  it("keeps clock reminders separate from the shell policy controls", () => {
    // Timing shares PreToolUse with the policy hooks, so each provider keeps its reminder rows out of the policy evidence.
    for (const [provider, caseIds] of [
      ["claude", ["C27", "C28"]],
      ["codex", ["C25", "C26"]],
    ] as const) {
      const timing =
        getHookSpec("milestone-timing")?.providerEvidence?.[provider];
      assert.ok(timing, provider);
      assert.deepEqual(
        timing.hostCaptures?.map((row) => row.caseId),
        caseIds,
      );
      for (const row of timing.hostCaptures ?? []) {
        const policy = hostEvidence(provider, row.host);
        // A current row carries its capture; an incomplete one keeps only its historical receipt.
        const receipt = row.capture ?? row.historicalCapture;
        assert.equal(receipt?.modelResultVisibility, "visible", row.caseId);
        assert.notEqual(
          receipt?.artifactSha256,
          (policy.capture ?? policy.historicalCapture)?.artifactSha256,
          row.caseId,
        );
      }
      assert.deepEqual(
        getHookSpec("deny-dangerous")?.providerEvidence?.[
          provider
        ]?.hostCaptures?.filter((row) =>
          (caseIds as readonly string[]).includes(row.caseId),
        ),
        [],
        provider + ": timing rows must not count as policy delivery",
      );
    }
  });

  it("keeps renewed Stop versions separate from earlier event captures", () => {
    // A Stop result must stay tied to its own event, even when the same agent also ran a policy hook.
    for (const [caseId, provider, host, version, verification] of [
      ["C3", "claude", "windows", "2.1.346", "incomplete"],
      ["C12", "claude", "wsl", "2.1.346", "incomplete"],
      ["C15", "codex", "wsl", "0.177.1", "incomplete"],
    ] as const) {
      const stop = getHookSpec("post-turn-safety")?.providerEvidence?.[
        provider
      ]?.hostCaptures?.find((row) => row.host === host);
      const earlier = hostEvidence(provider, host);
      // A verified row carries its current capture; an incomplete one keeps only its historical receipt.
      const stopReceipt = stop?.capture ?? stop?.historicalCapture;
      const earlierReceipt = earlier.capture ?? earlier.historicalCapture;
      assert.equal(stop?.caseId, caseId);
      assert.equal(stop.verification, verification);
      assert.equal(stopReceipt?.providerVersion, version);
      assert.equal(stopReceipt?.resultDelivery, "delivered");
      assert.equal(stopReceipt?.continuationBehavior, "continued");
      assert.ok(earlierReceipt);
      assert.notEqual(
        stopReceipt?.artifactSha256,
        earlierReceipt.artifactSha256,
        caseId + ": the Stop capture must not reuse the pre-tool receipt",
      );
    }
  });

  it("retains historical delivery receipts for stale provider captures", () => {
    // The evaluator changed after these captures, so none of them attests the current runtime.
    // Keeping the original receipts lets the Hooks page report prior delivery as verified on an earlier build.
    for (const [provider, host, caseId, providerVersion] of [
      ["copilot", "windows", "C7", "1.0.103"],
      ["copilot", "wsl", "C16", "1.0.114"],
      ["antigravity", "windows", "C9", "1.4.8"],
      ["antigravity", "wsl", "C18", "1.4.12"],
    ] as const) {
      const row = hostEvidence(provider, host);
      assert.equal(row.caseId, caseId);
      assert.equal(row.verification, "incomplete", caseId);
      assert.equal(row.capture, undefined, caseId);
      assert.equal(
        row.historicalCapture?.providerVersion,
        providerVersion,
        caseId,
      );
      assert.equal(row.historicalCapture?.resultDelivery, "delivered", caseId);
      assert.notEqual(
        row.historicalCapture?.runtimeSha256["policy-evaluation.mjs"],
        runtimeFileHash("policy-evaluation.mjs"),
        caseId + ": keep the policy evaluator the capture ran",
      );
    }
    const windowsCodex = hostEvidence("codex", "windows");
    assert.equal(windowsCodex.caseId, "C4");
    assert.equal(windowsCodex.verification, "incomplete");
    assert.equal(windowsCodex.historicalCapture?.providerVersion, "0.177.1");
    assert.match(
      windowsCodex.historicalCapture?.providerMode ?? "",
      /windows\.sandbox=mxc/u,
    );
    const wslCodex = hostEvidence("codex", "wsl");
    assert.equal(wslCodex.caseId, "C13");
    assert.equal(wslCodex.verification, "incomplete");
    assert.equal(wslCodex.historicalCapture?.providerVersion, "0.177.1");
    assert.doesNotMatch(
      wslCodex.historicalCapture?.providerMode ?? "",
      /windows\.sandbox/u,
    );
    assert.notEqual(
      windowsCodex.historicalCapture?.artifactSha256,
      wslCodex.historicalCapture?.artifactSha256,
    );
    assert.equal(wslCodex.originalCapture?.providerVersion, "0.169.0");
    // Copilot's Gruff rows keep the delivered observation and the launcher pin from their sessions.
    const currentLauncherHash = runtimeFileHash("hook-launch-runtime.mjs");
    for (const caseId of ["C8", "C17"]) {
      const row = HOOK_PROVIDER_HOST_EVIDENCE.find(
        (capture) => capture.caseId === caseId,
      );
      assert.equal(row?.verification, "incomplete", caseId);
      const receipt = row?.historicalCapture;
      assert.ok(receipt, caseId);
      assert.equal(receipt.resultDelivery, "delivered", caseId);
      assert.notEqual(
        receipt.runtimeSha256["hook-launch-runtime.mjs"],
        currentLauncherHash,
        caseId + ": keep the launcher hash from the capture",
      );
    }
    // The WSL Gruff row keeps its November receipt alongside the later December delivery.
    const codexRows = HOOK_PROVIDER_HOST_EVIDENCE.filter(
      (row) => row.provider === "codex",
    );
    const historicalReceipts = codexRows.flatMap((row) => {
      const receipt = row.originalCapture ?? row.historicalCapture;
      return receipt?.providerVersion === "0.169.0"
        ? [[row.caseId, receipt] as const]
        : [];
    });
    assert.deepEqual(
      historicalReceipts.map(([caseId]) => caseId),
      ["C13", "C14", "C15"],
    );
    // A past capture still describes the launcher the user was running when it was recorded.
    for (const [caseId, receipt] of historicalReceipts) {
      assert.notEqual(
        receipt.runtimeSha256["hook-launch.mjs"],
        runtimeFileHash("hook-launch.mjs"),
        caseId + ": retain the original launcher hash",
      );
    }
  });

  it("reports December Claude policy and Gruff deliveries as earlier builds and keeps each November receipt", () => {
    // Shared launcher runtime changes made December sessions historical; November sessions stay as original deliveries.
    for (const caseId of ["C1", "C2", "C10", "C11"]) {
      const row = HOOK_PROVIDER_HOST_EVIDENCE.find(
        (capture) => capture.caseId === caseId,
      );
      assert.equal(row?.verification, "incomplete", caseId);
      assert.equal(row?.capture, undefined, caseId);
      const { historicalCapture, originalCapture } = row;
      assert.ok(historicalCapture && originalCapture, caseId);
      assert.equal(historicalCapture.providerVersion, "2.1.346", caseId);
      assert.equal(historicalCapture.trustState, "trusted", caseId);
      assert.equal(originalCapture.providerVersion, "2.1.330", caseId);
      assert.notEqual(
        historicalCapture.artifactSha256,
        originalCapture.artifactSha256,
        caseId,
      );
      // The shared launcher modules changed after December 13, so these receipts describe an earlier build.
      assert.deepEqual(
        filesChangedSinceCapture(historicalCapture, [
          "run-hook.mjs",
          "hook-launch.mjs",
          "hook-launch-runtime.mjs",
          "hook-provider-adapters.mjs",
        ]),
        [
          "run-hook.mjs",
          "hook-launch.mjs",
          "hook-launch-runtime.mjs",
          "hook-provider-adapters.mjs",
        ],
        caseId,
      );
      assert.notDeepEqual(
        filesChangedSinceCapture(
          originalCapture,
          Object.keys(historicalCapture.runtimeSha256),
        ),
        [],
        caseId,
      );
    }
  });

  it("reports the December Claude Stop deliveries as earlier builds and keeps November receipts", () => {
    const hook = getHookSpec("post-turn-safety");
    const evidence = hook?.providerEvidence?.claude;
    assert.ok(hook && evidence);
    assert.deepEqual(earlierBuildDelivery(evidence), [
      {
        host: "windows",
        providerVersion: "2.1.346",
        capturedAt: "2026-12-13T07:01:59.695Z",
      },
      {
        host: "wsl",
        providerVersion: "2.1.346",
        capturedAt: "2026-12-13T06:57:35.256Z",
      },
    ]);
    for (const row of evidence.hostCaptures ?? []) {
      assert.equal(row.verification, "incomplete", row.caseId);
      assert.equal(row.capture, undefined, row.caseId);
      const { historicalCapture, originalCapture } = row;
      assert.ok(historicalCapture && originalCapture, row.caseId);
      assert.equal(historicalCapture.providerVersion, "2.1.346", row.caseId);
      assert.equal(originalCapture.providerVersion, "2.1.330", row.caseId);
      assert.deepEqual(
        filesChangedSinceCapture(historicalCapture, hook.scriptFiles),
        [
          "run-hook.mjs",
          "hook-launch.mjs",
          "hook-launch-runtime.mjs",
          "hook-provider-adapters.mjs",
          "post-turn-safety.mjs",
          "post-turn/binary.mjs",
          "post-turn/context.mjs",
          "post-turn/controller.mjs",
          "post-turn/recovery.mjs",
          "post-turn/scanner.mjs",
        ],
        row.caseId,
      );
    }
  });

  it("reports the December Codex Gruff deliveries as earlier builds on both hosts", () => {
    const evidence = getHookSpec("gruff-code-quality")?.providerEvidence?.codex;
    assert.ok(evidence);
    assert.deepEqual(earlierBuildDelivery(evidence), [
      {
        host: "windows",
        providerVersion: "0.177.1",
        capturedAt: "2026-12-12T09:53:58Z",
      },
      {
        host: "wsl",
        providerVersion: "0.177.1",
        capturedAt: "2026-12-12T09:52:18Z",
      },
    ]);
    const changedFiles = [
      "gruff-code-quality.mjs",
      "gruff/ranges.mjs",
      "gruff/scope.mjs",
    ];
    for (const row of evidence.hostCaptures ?? []) {
      assert.equal(row.capture, undefined, row.caseId);
      const receipt = row.historicalCapture;
      assert.ok(receipt, row.caseId);
      for (const file of changedFiles)
        assert.ok(
          receipt.runtimeSha256[file],
          `${row.caseId}: missing ${file}`,
        );
      assert.deepEqual(
        filesChangedSinceCapture(receipt, changedFiles),
        changedFiles,
        row.caseId,
      );
    }
  });

  it("retains both Gruff captures for each Antigravity host and reports the most recent delivery", () => {
    const evidence =
      getHookSpec("gruff-code-quality")?.providerEvidence?.antigravity;
    assert.ok(evidence);
    const deliveries = earlierBuildDelivery(evidence);
    assert.equal(deliveries?.length, 2);
    for (const row of evidence.hostCaptures ?? []) {
      const { originalCapture, historicalCapture } = row;
      assert.ok(originalCapture && historicalCapture, row.caseId);
      assert.notEqual(
        originalCapture.artifactSha256,
        historicalCapture.artifactSha256,
        row.caseId,
      );
      assert.notEqual(
        originalCapture.runtimeSha256["gruff/antigravity.mjs"],
        historicalCapture.runtimeSha256["gruff/antigravity.mjs"],
        row.caseId,
      );
      assert.equal(
        deliveries?.find((entry) => entry.host === row.host)?.capturedAt,
        historicalCapture.capturedAt,
        row.caseId,
      );
    }
  });

  it("counts earlier captures as proof only when every recorded host delivered", () => {
    // The Hooks page says "verified on an earlier build" only for these agent and hook pairs.
    const proven: string[] = [];
    for (const hook of listHookSpecs()) {
      // A hook with no provider evidence has no receipts to count.
      for (const [provider, evidence] of Object.entries(
        hook.providerEvidence ?? {},
      )) {
        const receipts = earlierBuildDelivery(evidence);
        // Every receipt names its host, so the label can say where delivery was seen.
        if (
          receipts &&
          evidence.effectiveSupportGate === "provider-capture-earlier-build"
        )
          proven.push(
            `${provider}/${hook.id}: ${receipts.map((receipt) => receipt.host).join("+")}`,
          );
      }
    }
    assert.deepEqual(proven.sort(), [
      "antigravity/deny-dangerous: windows+wsl",
      "antigravity/deny-git-mutations: windows+wsl",
      "antigravity/gruff-code-quality: windows+wsl",
      "antigravity/milestone-timing: windows+wsl",
      "antigravity/post-turn-safety: windows+wsl",
      "claude/deny-dangerous: windows+wsl",
      "claude/deny-git-mutations: windows+wsl",
      "claude/gruff-code-quality: windows+wsl",
      "claude/milestone-timing: windows+wsl",
      "claude/post-turn-safety: windows+wsl",
      "codex/deny-dangerous: windows+wsl",
      "codex/deny-git-mutations: windows+wsl",
      "codex/gruff-code-quality: windows+wsl",
      "codex/milestone-timing: windows+wsl",
      "codex/post-turn-safety: windows+wsl",
      "copilot/deny-dangerous: windows+wsl",
      "copilot/deny-git-mutations: windows+wsl",
      "copilot/gruff-code-quality: windows+wsl",
    ]);
    // Claude rows retain their December deliveries as historicalCapture and November deliveries as originalCapture.
    const claude = getHookSpec("deny-dangerous")?.providerEvidence?.claude;
    assert.ok(claude);
    assert.deepEqual(earlierBuildDelivery(claude), [
      {
        host: "windows",
        providerVersion: "2.1.346",
        capturedAt: "2026-12-13T07:01:29.847Z",
      },
      {
        host: "wsl",
        providerVersion: "2.1.346",
        capturedAt: "2026-12-13T06:56:07.716Z",
      },
    ]);
    // Losing the Windows receipt must leave the WSL result insufficient on its own.
    const codex = getHookSpec("deny-dangerous")?.providerEvidence?.codex;
    assert.ok(codex);
    const [windows, wsl] = codex.hostCaptures ?? [];
    assert.ok(windows?.historicalCapture && wsl?.historicalCapture);
    assert.equal(earlierBuildDelivery(codex)?.length, 2);
    const incomplete: HookProviderHostEvidence = {
      ...windows,
      verification: "incomplete",
    };
    delete incomplete.historicalCapture;
    assert.equal(
      earlierBuildDelivery({ ...codex, hostCaptures: [incomplete, wsl] }),
      null,
    );
    // A gate with no host rows has nothing to count.
    assert.equal(earlierBuildDelivery({ ...claude, hostCaptures: [] }), null);
    // The reviewed gate and the receipts must agree: no earlier-build gate without full receipts, and no proven row left reading stale.
    for (const hook of listHookSpecs()) {
      // Gates other than these two make no claim about earlier captures.
      for (const [provider, evidence] of Object.entries(
        hook.providerEvidence ?? {},
      )) {
        const gate = currentHookProviderSupportGate(evidence);
        if (
          gate !== "provider-capture-earlier-build" &&
          gate !== "provider-capture-stale"
        )
          continue;
        assert.equal(
          gate === "provider-capture-earlier-build",
          earlierBuildDelivery(evidence) !== null,
          `${provider}/${hook.id}: the reviewed gate must match its receipts`,
        );
      }
    }
    // Codex rows hold only earlier receipts, so a fault written into one is the receipt the claim reads.
    // A host on security hold keeps the warning, whatever its earlier capture recorded.
    assert.equal(
      earlierBuildDelivery({
        ...codex,
        hostCaptures: [{ ...windows, verification: "security-hold" }, wsl],
      }),
      null,
      "security hold",
    );
    // A receipt that did not deliver, or came from an untrusted session, keeps the warning.
    for (const fault of [
      { resultDelivery: "not-delivered" },
      { supportOutcome: "inconclusive" },
      { trustState: "untrusted" },
    ] as const) {
      assert.equal(
        earlierBuildDelivery({
          ...codex,
          hostCaptures: [
            {
              ...windows,
              historicalCapture: { ...windows.historicalCapture, ...fault },
            },
            wsl,
          ],
        }),
        null,
        JSON.stringify(fault),
      );
    }
  });
});
