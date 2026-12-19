/**
 * Run the Hooks view helpers against project snapshots. A saved switch, a local
 * registration and a delivered result have different meanings on the card.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";
import { ScriptTarget, transpileModule } from "typescript";
import { listHookSpecs } from "../../src/cli/server/hooks-registry.js";
import {
  readAllHookStates,
  type HookAgentState,
  type HookState,
} from "../../src/cli/server/hook-registrar.js";
import { withTempProject } from "./hook-registrar.helpers.js";

const DASHBOARD = resolve(import.meta.dirname, "../../src/dashboard");
const source = readFileSync(
  resolve(DASHBOARD, "dashboard-app-hook-setup-fragments.ts"),
  "utf8",
);
const script = transpileModule(source, {
  compilerOptions: { target: ScriptTarget.ES2022 },
}).outputText;

/** Only the presentation methods used by this view, with stable agent names across fixtures. */
const view = runInNewContext(`${script}
({
  ...dashboardHookSetupActionsFragment([]),
  ...dashboardHookSummaryFragment(),
  ...dashboardHookFilterActionsFragment(),
  agentName: (id) => id === 'codex' ? 'Codex' : id,
})`) as {
  hookCoverage: (
    hook: HookState,
  ) => Array<{ label: string; severity: string; agents: string[] }>;
  hookDiagnostics: (hook: HookState) => Array<{
    label: string;
    detail: string;
    command: string | null;
    severity: string;
  }>;
  hookDeliveryEvidence: (hook: HookState) => Array<{
    label: string;
    severity: string;
    detail: string;
  }>;
  hookMatchesFilter: (hook: HookState, filter: string) => boolean;
  hookSectionFor: (hook: HookState) => string;
};

/** Keep the full provider matrix from the registrar, varying just the facts under test. */
function projectHook(id = "deny-dangerous"): HookState {
  let row: HookState | undefined;
  withTempProject((root) => {
    row = readAllHookStates(root).find((hook) => hook.id === id);
  });
  assert.ok(row);
  return row;
}

describe("dashboard Hooks view", () => {
  it("keeps release evidence behind a separate disclosure inside Agent details", () => {
    const html = readFileSync(resolve(DASHBOARD, "views/hooks.html"), "utf8");
    const evidence = html.match(
      /<details\s+class="gf-hook-evidence"[\s\S]*?<\/details>/u,
    )?.[0];
    assert.ok(evidence);
    assert.match(evidence, /Maintainer diagnostics/u);
    assert.match(evidence, /hookDeliveryEvidence\(hook\)/u);
    assert.doesNotMatch(evidence, /<details[^>]*\bopen\b/u);
    const diagnostics = html.match(
      /<details class="gf-hook-diagnostics">[\s\S]*?<\/details>/u,
    )?.[0];
    assert.ok(diagnostics);
    assert.ok(diagnostics.includes(evidence));
    assert.match(diagnostics, /Agent details/u);
    assert.match(diagnostics, /hookDiagnostics\(hook\)/u);
    assert.match(diagnostics, /x-text="row.command"/u);
    const card = html.replace(diagnostics, "");
    assert.match(card, /role="switch"/u);
    assert.match(card, /hookCoverage\(hook\)/u);
    assert.match(card, /Needs attention/u);
    assert.doesNotMatch(
      card,
      /repairSummary|hookDiagnostics|effectiveStateLabel|Ineffective hooks/u,
    );
  });

  it("excludes unconfigured agents from coverage, drift and attention", () => {
    const hook = projectHook();
    assert.equal(view.hookCoverage(hook).length, 0);
    assert.equal(view.hookMatchesFilter(hook, "attention"), false);
    assert.equal(view.hookMatchesFilter(hook, "drift"), false);
    hook.projectAgentIds = ["codex"];
    assert.equal(view.hookCoverage(hook)[0].agents.join(), "Codex");
    assert.equal(view.hookMatchesFilter(hook, "attention"), true);
    assert.equal(view.hookMatchesFilter(hook, "drift"), true);
    assert.match(view.hookDiagnostics(hook)[0].command ?? "", /hooks sync/u);
  });

  it("warns before replacing a registered command that differs from the managed command", () => {
    const hook = projectHook();
    hook.projectAgentIds = ["codex"];
    const state = hook.agents.codex;
    assert.equal(view.hookCoverage(hook)[0].label, "Not registered");
    state.registrationIssue = "command-or-response-mismatch";
    assert.equal(
      view.hookCoverage(hook)[0].label,
      "Registered command differs",
    );
    assert.equal(
      view.hookDeliveryEvidence(hook)[0].label,
      "Registered command differs",
    );
    assert.match(view.hookDiagnostics(hook)[0].detail, /Review local edits/u);
  });

  it("groups local configuration without promoting historical delivery to effective", () => {
    const hook = projectHook();
    hook.projectAgentIds = ["codex", "claude"];
    const local = {
      ...hook.agents.codex,
      installed: true,
      isRegistered: true,
      isCurrentVersionInstalled: true,
      isTrusted: true,
      registrationIssue: null,
      installationIssue: null,
      drift: undefined,
      reason: undefined,
      repairCommand: null,
      repairSummary: "Recapture live delivery.",
    };
    hook.agents.codex = {
      ...local,
      effectiveState: { status: "provider-capture-stale", severity: "warning" },
      effectiveStateLabel: "provider capture stale",
    };
    hook.agents.claude = {
      ...local,
      effectiveState: {
        status: "provider-capture-earlier-build",
        severity: "neutral",
      },
      effectiveStateLabel: "verified on an earlier build",
    };
    const coverage = view.hookCoverage(hook);
    assert.equal(coverage.length, 1);
    assert.equal(coverage[0].label, "Configured");
    assert.equal(coverage[0].agents.join(), "Codex,claude");
    assert.equal(coverage[0].severity, "neutral");
    assert.equal(view.hookMatchesFilter(hook, "attention"), false);
    assert.equal(view.hookMatchesFilter(hook, "drift"), false);
    const details = view.hookDiagnostics(hook);
    assert.equal(details[0].label, "Configured");
    assert.equal(details[1].label, "Configured");
    assert.equal(details[0].detail, "");
    assert.equal(details[1].detail, "");
    const evidence = view.hookDeliveryEvidence(hook);
    assert.equal(evidence[0].label, "provider capture stale");
    assert.equal(evidence[0].detail, local.repairSummary);
    assert.equal(evidence[0].severity, "warning");
    assert.equal(evidence[1].label, "verified on an earlier build");
    assert.equal(evidence[1].severity, "neutral");
  });

  it("explains configured Antigravity delivery without a manual workaround", () => {
    for (const [id, detail] of [
      ["gruff-code-quality", /next model call/u],
      ["post-turn-safety", /resume once/u],
    ] as const) {
      const hook = projectHook(id);
      hook.projectAgentIds = ["antigravity"];
      hook.enabled = true;
      assert.equal(hook.agents.antigravity.supported, true);
      Object.assign(hook.agents.antigravity, {
        drift: undefined,
        effectiveState: { status: "effective", severity: "neutral" },
      });
      const [row] = view.hookDiagnostics(hook);
      assert.equal(row.label, "Configured");
      assert.match(row.detail, detail);
      assert.equal(row.command, null);
    }
    const html = readFileSync(resolve(DASHBOARD, "views/hooks.html"), "utf8");
    assert.match(html, /codex\|claude\|antigravity/u);
    assert.match(html, /conversation ID/u);
  });

  it("describes supported timing as configured and keeps its provider gap in maintainer diagnostics", () => {
    const hook = projectHook("milestone-timing");
    hook.projectAgentIds = ["codex"];
    assert.equal(view.hookDeliveryEvidence(hook).length, 0);
    hook.enabled = true;
    Object.assign(hook.agents.codex, {
      installed: true,
      isRegistered: true,
      isCurrentVersionInstalled: true,
      isTrusted: true,
      effectiveState: { status: "provider-undocumented", severity: "warning" },
      effectiveStateLabel: "provider undocumented",
    });
    assert.equal(view.hookDiagnostics(hook)[0].label, "Configured");
    assert.equal(view.hookDiagnostics(hook)[0].detail, "");
    assert.equal(
      view.hookDeliveryEvidence(hook)[0].label,
      "provider undocumented",
    );
    assert.equal(view.hookMatchesFilter(hook, "attention"), false);
  });

  it("keeps a missing project record distinct from a provider exclusion", () => {
    const hook = projectHook();
    hook.projectAgentIds = ["codex"];
    Reflect.deleteProperty(hook.agents, "codex");
    assert.equal(view.hookMatchesFilter(hook, "attention"), true);
    assert.match(view.hookDiagnostics(hook)[0].detail, /Refresh/u);
  });

  const issues: HookAgentState["effectiveState"][] = [
    { status: "installation-stale", severity: "warning" },
    { status: "runtime-untrusted", severity: "danger" },
    { status: "result-undelivered", severity: "danger" },
    { status: "not-observed", severity: "warning" },
    { status: "scenario-unverified", severity: "warning" },
  ];
  for (const issue of issues) {
    it(`keeps ${issue.status} visible without registration drift`, () => {
      const hook = projectHook();
      hook.projectAgentIds = ["codex"];
      Object.assign(hook.agents.codex, {
        drift: undefined,
        effectiveState: issue,
        effectiveStateLabel: issue.status,
      });
      assert.equal(view.hookMatchesFilter(hook, "attention"), true);
      assert.equal(view.hookMatchesFilter(hook, "drift"), false);
      assert.equal(view.hookCoverage(hook)[0].severity, issue.severity);
    });
  }

  it("keeps the optional clock in Workflow and flags a registration that ignores the off choice", () => {
    const hook = projectHook("milestone-timing");
    hook.projectAgentIds = ["codex", "copilot"];
    assert.equal(hook.name, "Milestone clock reminders");
    assert.match(hook.description, /plans time select/u);
    assert.equal(view.hookSectionFor(hook), "workflow");
    assert.equal(view.hookMatchesFilter(hook, "disabled"), true);
    assert.equal(view.hookMatchesFilter(hook, "attention"), false);
    assert.equal(view.hookCoverage(hook)[1].label, "Unsupported");
    assert.match(view.hookDiagnostics(hook)[1].detail, /Copilot/u);
    hook.agents.codex.drift = "desired-off-actual-on";
    assert.equal(view.hookMatchesFilter(hook, "attention"), true);
    assert.match(view.hookDiagnostics(hook)[0].detail, /Re-sync/u);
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
      ["milestone-timing/copilot", "post-turn-safety/copilot"],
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
