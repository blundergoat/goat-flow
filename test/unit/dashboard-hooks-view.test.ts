/**
 * Protects the Hooks dashboard's effective-state and support disclosures.
 * Use these checks when hook labels, repair rows, summary counts, or provider
 * exclusions change so installed files cannot be rendered as proven coverage.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { listHookSpecs } from "../../src/cli/server/hooks-registry.js";

const PROJECT_ROOT = resolve(import.meta.dirname, "..", "..");
const HOOKS_VIEW_PATH = resolve(
  PROJECT_ROOT,
  "src",
  "dashboard",
  "views",
  "hooks.html",
);
const HOOKS_APP_FRAGMENT_PATH = resolve(
  PROJECT_ROOT,
  "src",
  "dashboard",
  "dashboard-app-hook-setup-fragments.ts",
);

describe("dashboard Hooks view", () => {
  it("renders unsupported agent reasons inline", () => {
    const html = readFileSync(HOOKS_VIEW_PATH, "utf-8");
    const appSource = readFileSync(HOOKS_APP_FRAGMENT_PATH, "utf-8");

    assert.match(html, /unsupportedHookAgents\(hook\)\.length > 0/);
    assert.match(html, /class="gf-hook-unsupported"/);
    assert.match(html, /class="gf-hook-unsupported-reason"/);
    assert.match(html, /x-text="agentId \+ ' unsupported'"/);
    assert.match(appSource, /unsupportedHookAgents\(hook: HookState\)/);
    assert.match(appSource, /!state\.supported && Boolean\(state\.reason\)/);
    assert.match(appSource, /return state\.effectiveStateLabel/);
  });

  // Enabled but incomplete chains need a dedicated filter, repair row, and non-green legend.
  it("renders canonical effective-state labels and repairs", () => {
    const html = readFileSync(HOOKS_VIEW_PATH, "utf-8");
    const appSource = readFileSync(HOOKS_APP_FRAGMENT_PATH, "utf-8");

    assert.match(html, />Effective surfaces</u);
    assert.match(html, />Ineffective hooks</u);
    assert.match(html, /hooksFilter === 'ineffective'/u);
    assert.match(html, /ineffectiveHookAgents\(hook\)\.length > 0/u);
    assert.match(html, /state\.repairCommand \|\| state\.repairSummary/u);
    assert.doesNotMatch(html, /installed and enforced/u);
    assert.match(appSource, /hookHasIneffectiveCoverage\(hook: HookState\)/u);
    assert.match(appSource, /state\.effectiveState\.status === "effective"/u);
    assert.match(appSource, /state\.effectiveState\.severity === "success"/u);
  });

  // Proof from an earlier build has nothing to repair, so it gets its own row, pill, count and legend entry.
  it("shows earlier-build proof apart from repairs and disabled hooks", () => {
    const html = readFileSync(HOOKS_VIEW_PATH, "utf-8");
    const appSource = readFileSync(HOOKS_APP_FRAGMENT_PATH, "utf-8");
    const repairRows =
      /ineffectiveHookAgents\(hook: HookState\)[\s\S]*?\n {4}\},/u.exec(
        appSource,
      )?.[0] ?? "";

    assert.match(html, /aria-label="Hooks verified on an earlier build"/u);
    assert.match(html, /earlierBuildHookAgents\(hook\)\.length > 0/u);
    assert.match(html, />Verified on an earlier build</u);
    assert.match(html, /gf-hooks-swatch is-earlier/u);
    assert.match(
      repairRows,
      /status !== "provider-capture-earlier-build"/u,
      "an earlier-build surface is still listed as a repair",
    );
    assert.match(appSource, /return "gf-hook-status-earlier";/u);
  });

  it("keeps current provider exclusions paired with reasons", () => {
    const providerExclusions = listHookSpecs().flatMap((hook) =>
      Object.entries(hook.unsupportedAgents ?? {}).map(
        ([providerId, reason]) => ({
          hookId: hook.id,
          event: hook.event,
          providerId,
          reason,
        }),
      ),
    );

    assert.deepEqual(
      providerExclusions
        .map(({ hookId, providerId }) => `${hookId}/${providerId}`)
        .sort(),
      [
        "gruff-code-quality/antigravity",
        "milestone-timing/antigravity",
        "milestone-timing/copilot",
        "post-turn-safety/antigravity",
        "post-turn-safety/copilot",
      ],
    );
    // Every excluded provider gives the Hooks screen a practical reason beside its non-green state.
    for (const providerExclusion of providerExclusions) {
      const exclusionId = `${providerExclusion.hookId}/${providerExclusion.providerId}`;
      assert.equal(
        providerExclusion.event === "PreToolUse",
        providerExclusion.hookId === "milestone-timing",
        `${exclusionId} must preserve existing pre-tool policy coverage`,
      );
      assert.match(
        providerExclusion.reason,
        /^(Antigravity|Copilot) /u,
        `${exclusionId} has no provider-named reason`,
      );
    }
  });
});
