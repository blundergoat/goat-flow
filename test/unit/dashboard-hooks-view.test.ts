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
import { renderGruffSetup } from "../../src/cli/help.js";
import { renderHooksText } from "../../src/cli/hooks-command.js";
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
  it("shows the saved ID beside the hook name and keeps repair steps in Agent details", () => {
    const html = readFileSync(resolve(DASHBOARD, "views/hooks.html"), "utf8");
    assert.match(
      html,
      /<h2 x-text="hook.name"><\/h2>\s*<code x-text="hook.id"><\/code>/u,
    );
    assert.doesNotMatch(
      html,
      /hookDeliveryEvidence|earlier build|Maintainer diagnostics/iu,
    );
    const diagnostics = html.match(
      /<details class="gf-hook-diagnostics">[\s\S]*?<\/details>/u,
    )?.[0];
    assert.ok(diagnostics);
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
    assert.equal(view.hookCoverage(hook)[0].label, "Needs setup");
    state.registrationIssue = "command-or-response-mismatch";
    assert.equal(view.hookCoverage(hook)[0].label, "Needs repair");
    assert.match(view.hookDiagnostics(hook)[0].detail, /Review local edits/u);
  });

  it("keeps both the scan-root fix and the local command warning visible", () => {
    const hook = projectHook("post-turn-safety");
    hook.projectAgentIds = ["codex"];
    hook.agents.codex.effectiveState = {
      status: "effective",
      severity: "success",
    };
    assert.equal(view.hookCoverage(hook)[0].label, "Needs setup");
    assert.match(renderHooksText([hook], "."), /codex: Needs setup/u);
    hook.agents.codex.registrationIssue = "command-or-response-mismatch";
    const [row] = view.hookDiagnostics(hook);
    assert.equal(row.label, "Needs repair");
    assert.match(row.detail, /Review local edits/u);
    assert.match(row.detail, /Configure valid scan roots/u);
    assert.equal(row.command, null);
  });

  it("distinguishes an unresolved delivery warning from an earlier successful capture", () => {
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
    assert.equal(coverage.length, 2);
    assert.equal(coverage[0].label, "Needs repair");
    assert.equal(coverage[0].severity, "warning");
    assert.equal(coverage[1].label, "Configured");
    assert.equal(coverage[1].severity, "neutral");
    assert.equal(view.hookMatchesFilter(hook, "attention"), true);
    assert.equal(view.hookMatchesFilter(hook, "drift"), false);
    const details = view.hookDiagnostics(hook);
    assert.equal(details[0].detail, local.repairSummary);
    assert.doesNotMatch(details[1].detail, /earlier build|recapture/iu);
  });

  it("explains configured Antigravity delivery without a manual workaround", () => {
    for (const [id, detail] of [
      ["gruff-code-quality", /next model call/u],
      ["post-turn-safety", /resume once/u],
    ] as const) {
      const hook = projectHook(id);
      hook.projectAgentIds = ["antigravity"];
      hook.enabled = true;
      hook.scanRoots = null;
      assert.equal(hook.agents.antigravity.supported, true);
      Object.assign(hook.agents.antigravity, {
        drift: undefined,
        registrationIssue: null,
        effectiveState: { status: "effective", severity: "neutral" },
      });
      const [row] = view.hookDiagnostics(hook);
      assert.equal(row.label, "Configured");
      assert.match(row.detail, detail);
      assert.equal(row.command, null);
    }
    const html = readFileSync(resolve(DASHBOARD, "views/hooks.html"), "utf8");
    assert.doesNotMatch(
      html,
      /plans time select|Select a milestone for this session/u,
    );
  });

  it("states the same Gruff needs beside the switch as the terminal does", () => {
    const html = readFileSync(resolve(DASHBOARD, "views/hooks.html"), "utf8");
    const note = html
      .match(/<p class="[^"]*gf-hook-needs">(.*?)<\/p>/su)?.[1]
      ?.replace(/\s+/gu, " ");
    const terminal = renderGruffSetup().join("\n");
    const guide = /https:\S+/u.exec(terminal)?.[0];
    assert.ok(note);
    assert.ok(guide);
    // Without both, Gruff cannot check the edits the user turned it on for.
    assert.match(note, /Gruff analyzer for each language/u);
    assert.match(terminal, /Gruff analyzer for each language/u);
    assert.match(
      note,
      /\.gruff-&lt;lang&gt;\.yaml.*\.gruff-&lt;lang&gt;\.yml/u,
    );
    assert.match(terminal, /\.gruff-<lang>\.yaml or \.gruff-<lang>\.yml/u);
    // The guide must open the section that explains this setup, not the top of a long page.
    assert.ok(note.includes(`href="${guide}"`));
    const headings = readFileSync(
      resolve(DASHBOARD, "../../docs/cli.md"),
      "utf8",
    )
      .split("\n")
      .filter((line) => line.startsWith("#"))
      .map((line) =>
        line.replace(/^#+ /u, "").toLowerCase().replaceAll(" ", "-"),
      );
    assert.ok(headings.includes(guide.split("#")[1] ?? ""));
  });

  it("keeps missing provider documentation visible when Gruff is enabled", () => {
    const hook = projectHook("gruff-code-quality");
    hook.projectAgentIds = ["codex"];
    assert.equal(view.hookCoverage(hook)[0].label, "Disabled");
    hook.enabled = true;
    Object.assign(hook.agents.codex, {
      installed: true,
      isRegistered: true,
      isCurrentVersionInstalled: true,
      isTrusted: true,
      effectiveState: { status: "provider-undocumented", severity: "warning" },
      effectiveStateLabel: "provider undocumented",
    });
    assert.equal(view.hookDiagnostics(hook)[0].label, "Needs repair");
    assert.equal(view.hookMatchesFilter(hook, "attention"), true);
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
    { status: "provider-undocumented", severity: "warning" },
    { status: "provider-documentation-stale", severity: "warning" },
    { status: "provider-capture-absent", severity: "warning" },
    { status: "provider-capture-stale", severity: "warning" },
    { status: "provider-capture-inconclusive", severity: "warning" },
    { status: "provider-capture-untrusted", severity: "danger" },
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
        registrationIssue: null,
        repairCommand: null,
        repairSummary: "Check the installation.",
        effectiveState: issue,
        effectiveStateLabel: issue.status,
      });
      assert.equal(view.hookMatchesFilter(hook, "attention"), true);
      assert.equal(view.hookMatchesFilter(hook, "drift"), false);
      assert.equal(view.hookCoverage(hook)[0].severity, issue.severity);
      assert.match(
        view.hookDiagnostics(hook)[0].detail,
        /Check the installation/u,
      );
      const text = renderHooksText([hook], ".");
      assert.match(text, /codex: Needs repair/u);
      assert.match(text, /Check the installation/u);
      assert.equal(view.hookCoverage(hook)[0].label, "Needs repair");
    });
  }

  it("keeps Gruff in Quality and flags a registration that ignores the off choice", () => {
    const hook = projectHook("gruff-code-quality");
    hook.projectAgentIds = ["codex"];
    assert.equal(view.hookSectionFor(hook), "quality");
    assert.equal(view.hookMatchesFilter(hook, "disabled"), true);
    assert.equal(view.hookMatchesFilter(hook, "attention"), false);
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
      ["post-turn-safety/copilot"],
    );
    // Every excluded provider gives the Hooks screen a practical reason beside its non-green state.
    for (const providerExclusion of providerExclusions) {
      const exclusionId = `${providerExclusion.hookId}/${providerExclusion.providerId}`;
      assert.equal(
        providerExclusion.event,
        "Stop",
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
