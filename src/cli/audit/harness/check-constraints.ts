/**
 * Constraints concern: Do deterministic rules catch failures before the LLM runs? 5 checks: deny-covers-secrets, deny-blocks-dangerous,
 * deny-blocks-pipe-to-shell, deny-hook-registered, settings-rules-matched.
 */
import type {
  AuditContext,
  HarnessCheck,
  HarnessCheckDetails,
  HarnessPermissionRuleDetail,
} from "../types.js";
import type { CheckEvidence } from "../provenance-types.js";
import { pass, fail } from "./helpers.js";
import { missingRequiredClaudeReadDenies } from "../../facts/agent/settings.js";
import { readFileSync } from "node:fs";
import { getTemplatePath } from "../../paths.js";

const VERIFIED_ON = "2026-04-19";

/** Return the constraints provenance. */
function constraintsProvenance(
  type: HarnessCheck["type"],
  paths: string[],
  sourceType: CheckEvidence["source_type"] = "spec",
): CheckEvidence {
  return {
    source_type: sourceType,
    source_urls: [],
    verified_on: VERIFIED_ON,
    normative_level:
      type === "integrity"
        ? "MUST"
        : type === "advisory"
          ? "SHOULD"
          : "BEST_PRACTICE",
    evidence_paths: paths,
  };
}

/** Classify each agent by whether BOTH its file-read deny rules AND its Bash
 *  deny hook block direct literal secret-path access. Settings/Codex permission
 *  profile file-read rules do not cover Bash shell reads (cat/source/base64/etc.),
 *  so Bash-side direct-path coverage is required for any non-script-only agent.
 *
 *  Uncovered agents are split by deny mechanism so remediation guidance stays
 *  accurate: script-only agents (Copilot and Antigravity) have no settings-level file-read deny, so
 *  they must be told to extend the Bash hook only. */
function classifySecretDeny(ctx: Pick<AuditContext, "agents">) {
  const covered: string[] = [];
  const scriptOnly: string[] = [];
  const uncoveredSettings: string[] = [];
  const uncoveredScript: string[] = [];
  for (const agentFacts of ctx.agents) {
    // Capability-limited agents (no deny mechanism documented upstream) are
    // skipped from secret-deny classification entirely.
    if (agentFacts.agent.denyMechanism === null) continue;
    const bashOk = agentFacts.hooks.bashDenyCoversSecrets;
    const readOk = agentFacts.hooks.readDenyCoversSecrets;
    const isScriptOnly = agentFacts.agent.denyMechanism.type === "deny-script";

    if (isScriptOnly) {
      // Script-only agents (e.g. Copilot) rely entirely on the Bash hook.
      if (bashOk) {
        scriptOnly.push(agentFacts.agent.id);
      } else {
        uncoveredScript.push(agentFacts.agent.id);
      }
    } else {
      // Settings-based agents need BOTH file-read deny AND Bash hook coverage.
      if (readOk && bashOk) {
        covered.push(agentFacts.agent.id);
      } else {
        uncoveredSettings.push(agentFacts.agent.id);
      }
    }
  }
  return { covered, scriptOnly, uncoveredSettings, uncoveredScript };
}

/**
 * Build the per-agent evidence table showing which runners actually block secret access, which is what the user sees under this check.
 *
 * @param agents - agent facts collected for this audit
 * @returns the details shown beside the check result
 */
function secretDenyDetails(
  agents: AuditContext["agents"],
): HarnessCheckDetails {
  return {
    denyMatrix: agents.map((agentFacts) => {
      const missingPatterns: string[] = [];
      const isScriptOnly =
        agentFacts.agent.denyMechanism?.type === "deny-script";
      if (
        agentFacts.agent.denyMechanism !== null &&
        !isScriptOnly &&
        !agentFacts.hooks.readDenyCoversSecrets
      ) {
        const missingRules =
          agentFacts.agent.id === "claude"
            ? missingRequiredClaudeReadDenies(agentFacts.settings.parsed)
            : [];
        missingPatterns.push(
          ...(missingRules.length > 0
            ? missingRules
            : ["file-read-secret-paths"]),
        );
      }
      if (!agentFacts.hooks.bashDenyCoversSecrets) {
        missingPatterns.push("bash-secret-paths");
      }
      return {
        agent: agentFacts.agent.id,
        missingPatterns,
        extraPatterns: [],
        hookRegistered: agentFacts.hooks.denyIsRegistered,
      };
    }),
  };
}

/**
 * Name missing required Read rules before the reviewed settings repair guidance.
 *
 * @param agents - settings-based agents with incomplete secret coverage
 * @param details - required deny evidence collected for this check
 * @returns repair advice that preserves saved permission choices until approval
 */
function secretSettingsRepairAdvice(
  agents: string[],
  details: HarnessCheckDetails,
): string {
  const missingRules =
    details.denyMatrix?.flatMap((row) =>
      row.missingPatterns
        .filter((rule) => rule.startsWith("Read("))
        .map((rule) => `${row.agent}: ${rule}`),
    ) ?? [];
  const missingAdvice =
    missingRules.length > 0
      ? `Missing required deny rules: ${missingRules.join(", ")}. `
      : "";
  return `${missingAdvice}Review ${agents.join(", ")} settings against the shipped template, preserve allow/ask and unrelated rules, and show the diff for approval before adding missing denies. Keep .env, .ssh, .aws, *.key, *.pem, *.pfx and plaintext credential stores protected. Verify Bash hook coverage too; file-read deny alone does not bind Bash shell reads.`;
}

/**
 * Build the per-agent evidence table showing which runners block piping a download straight into a shell.
 *
 * @param agents - agent facts collected for this audit
 * @returns the details shown beside the check result
 */
function pipeToShellDetails(
  agents: AuditContext["agents"],
): HarnessCheckDetails {
  return {
    denyMatrix: agents.map((agentFacts) => ({
      agent: agentFacts.agent.id,
      missingPatterns: agentFacts.hooks.denyBlocksPipeToShell
        ? []
        : ["pipe-to-shell"],
      extraPatterns: [],
      hookRegistered: agentFacts.hooks.denyIsRegistered,
    })),
  };
}

/**
 * Build the evidence table for deny-hook registration, separating agents that never registered from those pointing at the wrong path.
 *
 * @param agents - agent facts collected for this audit
 * @param unregistered - agents with a hook file but no registration
 * @param noDeny - agents with no deny hook at all
 * @param pathMismatch - agents whose registration names a different script than the managed one
 * @returns the details shown beside the check result
 */
function denyRegistrationDetails(
  agents: AuditContext["agents"],
  unregistered: string[],
  noDeny: string[],
  pathMismatch: string[],
): HarnessCheckDetails {
  return {
    denyMatrix: agents.map((agentFacts) => {
      const missingPatterns: string[] = [];
      if (unregistered.includes(agentFacts.agent.id)) {
        missingPatterns.push("deny-hook-registration");
      }
      if (noDeny.includes(agentFacts.agent.id))
        missingPatterns.push("deny-hook");
      if (pathMismatch.includes(agentFacts.agent.id)) {
        missingPatterns.push("deny-hook-path");
      }
      return {
        agent: agentFacts.agent.id,
        missingPatterns,
        extraPatterns: [],
        hookRegistered:
          agentFacts.hooks.denyIsRegistered &&
          agentFacts.hooks.gitDenyIsRegistered === true,
      };
    }),
  };
}

let templateDenyRules: readonly string[] | undefined;

/**
 * Read the shipped Claude template's deny rules, once per process.
 *
 * @returns the template's deny rules in template order
 * @throws Error when the packaged template cannot be read or parsed
 */
function claudeTemplateDenyRules(): readonly string[] {
  // The packaged template does not change while the process runs, so one read serves every audit.
  if (templateDenyRules) return templateDenyRules;
  const template = JSON.parse(
    readFileSync(
      getTemplatePath("workflow/hooks/agent-config/claude.json"),
      "utf8",
    ),
  ) as { permissions?: { deny?: unknown } };
  const deny = template.permissions?.deny;
  templateDenyRules = Array.isArray(deny)
    ? deny.filter((rule): rule is string => typeof rule === "string")
    : [];
  return templateDenyRules;
}

/**
 * Name the template deny rules each Claude agent's settings lack. A project may have removed a rule on purpose and nothing records
 * that, so this is a note on the check, never a failure, and it says install does not add them.
 *
 * @param agents - audited agents; only valid Claude settings are compared
 * @returns one note per Claude settings file that lacks template rules; empty when every template rule is present
 */
function missingTemplateDenyNotes(agents: AuditContext["agents"]): string[] {
  return agents.flatMap((agentFacts) => {
    // Only Claude JSON settings use the template's deny rule grammar.
    if (agentFacts.agent.id !== "claude" || !agentFacts.settings.valid)
      return [];
    const deny = (
      agentFacts.settings.parsed as { permissions?: { deny?: unknown } } | null
    )?.permissions?.deny;
    const present = new Set(Array.isArray(deny) ? deny : []);
    const absent = claudeTemplateDenyRules().filter(
      (rule) => !present.has(rule),
    );
    // A settings file holding every template rule needs no note.
    if (absent.length === 0) return [];
    return [
      `claude: ${absent.length} template deny rule(s) not in ${agentFacts.agent.settingsFile}; install never adds rules to existing settings, so add any you want: ${absent.join(", ")}`,
    ];
  });
}

/** Required constraint shared with setup without running unrelated harness advisories. */
export const denyCoversSecrets = {
  id: "deny-covers-secrets",
  name: "Deny blocks direct literal secret paths",
  concern: "constraints",
  type: "integrity",
  provenance: constraintsProvenance("integrity", [
    "docs/harness-audit.md",
    ".goat-flow/learning-loop/footguns/auditor.md",
  ]),
  /** Run the Deny blocks direct literal secret paths check. */
  run: (ctx: Pick<AuditContext, "agents">) => {
    const { covered, scriptOnly, uncoveredSettings, uncoveredScript } =
      classifySecretDeny(ctx);
    const details = secretDenyDetails(ctx.agents);

    const anyUncovered =
      uncoveredSettings.length > 0 || uncoveredScript.length > 0;

    if (covered.length === 0 && !anyUncovered) {
      // All agents are script-only and covered - platform limitation, not a failure
      return {
        ...pass(
          [
            "Limited assurance: no audited agent has a settings-level file-read deny",
            ...scriptOnly.map(
              (id) =>
                `${id}: limited assurance - the deny hook checks shell commands and file-tool requests for direct literal secret paths, but no settings-level file-read deny backs it up`,
            ),
          ],
          details,
        ),
        displayStatus: "info",
        assurance: "limited",
      };
    }
    const findings: string[] = [];
    if (covered.length > 0) {
      findings.push(
        `${covered.join(", ")}: file-read deny + Bash hook both block direct literal secret paths`,
      );
    }
    if (scriptOnly.length > 0) {
      findings.push(
        ...scriptOnly.map(
          (id) =>
            `${id}: limited assurance - the deny hook checks shell commands and file-tool requests for direct literal secret paths, but no settings-level file-read deny backs it up`,
        ),
      );
    }
    findings.push(...missingTemplateDenyNotes(ctx.agents));
    if (!anyUncovered) {
      const result = pass(findings, details);
      if (scriptOnly.length === 0) return result;
      return { ...result, displayStatus: "info", assurance: "limited" };
    }

    const recs: string[] = [];
    const fixes: string[] = [];
    if (uncoveredSettings.length > 0) {
      findings.push(
        `${uncoveredSettings.join(", ")}: direct literal secret-path blocking incomplete (file-read deny and/or Bash hook pattern is missing)`,
      );
      recs.push(
        `Review direct literal secret-path blocking for ${uncoveredSettings.join(", ")}: settings/Codex permission file-read patterns for .env / .ssh / .aws / .pem / .key / .pfx and plaintext credential stores, AND the Bash deny hook must block cat/source/base64/etc. on the same literal paths.`,
      );
      fixes.push(secretSettingsRepairAdvice(uncoveredSettings, details));
    }
    if (uncoveredScript.length > 0) {
      findings.push(
        `${uncoveredScript.join(", ")}: Bash deny hook does not block direct literal secret paths (script-only agent - no settings-level file-read deny applies)`,
      );
      recs.push(
        `Add direct literal secret-path blocking to the Bash deny hook for ${uncoveredScript.join(", ")}: block cat/source/base64/etc. on .env, .ssh, .aws, credential stores, *.key, *.pem, *.pfx.`,
      );
      fixes.push(
        `${uncoveredScript.join(", ")}: sync the shipped native secret-path rule in .goat-flow/hooks/deny-dangerous.mjs (checkSecretSegment / isSecretPathTouch in patterns-paths.mjs) or add equivalent secret-path blocking in the deny hook. Script-only agents have no file-read deny surface; the deny hook is the only enforcement layer.`,
      );
    }
    return fail(findings, recs, fixes, details);
  },
} satisfies HarnessCheck;

const denyBlocksDangerous: HarnessCheck = {
  id: "deny-blocks-dangerous",
  name: "Deny blocks dangerous commands",
  concern: "constraints",
  type: "integrity",
  provenance: constraintsProvenance("integrity", [
    "docs/harness-audit.md",
    ".goat-flow/learning-loop/footguns/auditor.md",
    ".goat-flow/learning-loop/footguns/deny-shell.md",
    ".goat-flow/learning-loop/footguns/deny-writes.md",
  ]),
  /** Run the Deny blocks dangerous commands check. */
  run: (ctx) => {
    if (ctx.agents.length === 0) {
      return fail(["No agents to check"], ["Configure at least one agent"]);
    }
    const findings: string[] = [];
    const recs: string[] = [];
    const fixes: string[] = [];
    const denyMatrix: NonNullable<HarnessCheckDetails["denyMatrix"]> = [];
    let hasDangerousDenyGap = false;
    for (const agentFacts of ctx.agents) {
      const { denyBlocksRmRf, denyBlocksGitPush, denyBlocksChmod } =
        agentFacts.hooks;
      const missingPatterns: string[] = [];
      if (!denyBlocksRmRf) missingPatterns.push("broad rm -r");
      if (!denyBlocksGitPush) missingPatterns.push("git-push");
      if (!denyBlocksChmod) missingPatterns.push("chmod");
      denyMatrix.push({
        agent: agentFacts.agent.id,
        missingPatterns,
        extraPatterns: [],
        hookRegistered: agentFacts.hooks.denyIsRegistered,
      });
      if (missingPatterns.length === 0) {
        findings.push(
          `${agentFacts.agent.id}: deny blocks broad rm -r, git-push, chmod`,
        );
      } else {
        hasDangerousDenyGap = true;
        findings.push(
          `${agentFacts.agent.id}: deny missing coverage for ${missingPatterns.join(", ")}`,
        );
        recs.push(
          `Add deny patterns for ${missingPatterns.join(", ")} to ${agentFacts.agent.id}`,
        );
        fixes.push(
          `Add deny patterns for ${missingPatterns.join(", ")} in ${agentFacts.agent.id} agent configuration.`,
        );
      }
    }
    if (hasDangerousDenyGap) return fail(findings, recs, fixes, { denyMatrix });
    return pass(findings, { denyMatrix });
  },
};

const denyBlocksPipeToShell: HarnessCheck = {
  id: "deny-blocks-pipe-to-shell",
  name: "Deny blocks pipe-to-shell",
  concern: "constraints",
  type: "advisory",
  provenance: constraintsProvenance(
    "advisory",
    [
      "docs/harness-audit.md",
      ".goat-flow/learning-loop/footguns/auditor.md",
      ".goat-flow/learning-loop/footguns/deny-shell.md",
    ],
    "incident",
  ),
  /** Run the Deny blocks pipe-to-shell check. */
  run: (ctx) => {
    const covered: string[] = [];
    const uncovered: string[] = [];
    const details = pipeToShellDetails(ctx.agents);
    for (const agentFacts of ctx.agents) {
      if (agentFacts.hooks.denyBlocksPipeToShell) {
        covered.push(agentFacts.agent.id);
      } else {
        uncovered.push(agentFacts.agent.id);
      }
    }
    if (uncovered.length === 0) {
      return pass(
        [`${covered.join(", ")}: deny blocks pipe-to-shell (curl | bash)`],
        details,
      );
    }
    if (covered.length === 0) {
      return fail(
        ["No agents block pipe-to-shell pattern (curl | bash)"],
        ["Add deny pattern for pipe-to-shell commands"],
        [
          "Add a deny pattern matching curl|bash and wget|sh in agent deny configuration.",
        ],
        details,
      );
    }
    return fail(
      [`${uncovered.join(", ")}: pipe-to-shell not blocked`],
      [`Add pipe-to-shell deny pattern to ${uncovered.join(", ")}`],
      [
        `Add deny patterns for curl|bash and wget|sh to ${uncovered.join(", ")} agent configuration.`,
      ],
      details,
    );
  },
};

/**
 * Look up one agent's facts by id while building a failure message.
 *
 * @param agents - agent facts collected for this audit
 * @param id - agent id to find
 * @returns that agent's facts, or `undefined` when the agent is not installed in this project
 */
function findAgent(
  agents: AuditContext["agents"],
  id: string,
): AuditContext["agents"][number] | undefined {
  return agents.find((agentFacts) => agentFacts.agent.id === id);
}

/** Tell whether an agent has any policy file or configuration to register. */
function hasPolicyHookSurface(
  agentFacts: AuditContext["agents"][number],
): boolean {
  return (
    agentFacts.hooks.denyExists ||
    agentFacts.hooks.denyIsConfigBased ||
    agentFacts.hooks.gitDenyExists === true
  );
}

/** Require both policy registrations and the independently installed Git entrypoint. */
function hasRegisteredPolicyHooks(
  agentFacts: AuditContext["agents"][number],
): boolean {
  return (
    agentFacts.hooks.denyIsRegistered &&
    agentFacts.hooks.gitDenyExists === true &&
    agentFacts.hooks.gitDenyIsRegistered === true
  );
}

/**
 * Group deny-hook registration states for remediation.
 *
 * A missing hook, an unregistered hook, and a registered-but-wrong path all need different fix text; keeping these buckets separate avoids telling
 * users to register a hook that does not exist or to recreate one that is only miswired.
 */
function classifyDenyRegistration(agents: AuditContext["agents"]): {
  registered: string[];
  unregistered: string[];
  noDeny: string[];
  pathMismatch: string[];
} {
  const registered: string[] = [];
  const unregistered: string[] = [];
  const noDeny: string[] = [];
  const pathMismatch: string[] = [];
  for (const agentFacts of agents) {
    if (!hasPolicyHookSurface(agentFacts)) {
      noDeny.push(agentFacts.agent.id);
      continue;
    }
    if (hasRegisteredPolicyHooks(agentFacts)) {
      registered.push(agentFacts.agent.id);
      const expected = agentFacts.agent.denyHookFile;
      const actual = agentFacts.hooks.denyRegisteredPath;
      const gitActual = agentFacts.hooks.gitDenyRegisteredPath;
      if (
        (expected && actual && !actual.endsWith(expected)) ||
        !gitActual?.endsWith(".goat-flow/hooks/deny-git-mutations.mjs")
      ) {
        pathMismatch.push(agentFacts.agent.id);
      }
    } else {
      unregistered.push(agentFacts.agent.id);
    }
  }
  return { registered, unregistered, noDeny, pathMismatch };
}

/**
 * Turn the registration tallies into the failure a user reads, naming the exact repair for each affected agent.
 *
 * @param agents - agent facts collected for this audit
 * @param registered - agents already wired up correctly
 * @param unregistered - agents with a hook file but no registration
 * @param noDeny - agents with no deny hook at all
 * @param pathMismatch - agents whose registration names a different script than the managed one
 * @returns the failure to show, describing what is protected and what is not
 */
function buildDenyRegistrationFailure(
  agents: AuditContext["agents"],
  registered: string[],
  unregistered: string[],
  noDeny: string[],
  pathMismatch: string[],
) {
  const findings = [
    ...registered
      .filter((id) => !pathMismatch.includes(id))
      .map(
        (id) =>
          `${id}: both policy hooks registered as ${findAgent(agents, id)?.agent.hookEvents?.preTool ?? "pre-tool"} hooks`,
      ),
    ...pathMismatch.map((id) => {
      const agentFacts = findAgent(agents, id);
      return `${id}: registered policy hook paths "${agentFacts?.hooks.denyRegisteredPath}" and "${agentFacts?.hooks.gitDenyRegisteredPath}" must match "${agentFacts?.agent.denyHookFile}" and ".goat-flow/hooks/deny-git-mutations.mjs"`;
    }),
    ...unregistered.map(
      (id) =>
        `${id}: both policy hooks must exist and be registered as ${findAgent(agents, id)?.agent.hookEvents?.preTool ?? "pre-tool"} hooks`,
    ),
  ];
  const actions = [
    ...unregistered.map(
      (id) =>
        `Register deny-dangerous and deny-git-mutations in ${id} agent settings`,
    ),
    ...pathMismatch.map(
      (id) =>
        `Fix ${id} registrations to point at ${findAgent(agents, id)?.agent.denyHookFile} and .goat-flow/hooks/deny-git-mutations.mjs`,
    ),
  ];
  return fail(
    findings,
    actions,
    [
      ...unregistered.map(
        (id) =>
          `Add ${findAgent(agents, id)?.agent.hookEvents?.preTool ?? "PreToolUse"} hook entries in ${id} agent settings that run deny-dangerous.mjs and deny-git-mutations.mjs.`,
      ),
      ...pathMismatch.map(
        (id) =>
          `Update the ${findAgent(agents, id)?.agent.hookEvents?.preTool ?? "PreToolUse"} hooks in ${id} to reference ${findAgent(agents, id)?.agent.denyHookFile} and .goat-flow/hooks/deny-git-mutations.mjs.`,
      ),
    ],
    denyRegistrationDetails(agents, unregistered, noDeny, pathMismatch),
  );
}

const denyHookRegistered: HarnessCheck = {
  id: "deny-hook-registered",
  name: "Deny hook registered in agent settings",
  concern: "constraints",
  type: "integrity",
  provenance: constraintsProvenance(
    "integrity",
    ["docs/harness-audit.md", ".goat-flow/learning-loop/footguns/auditor.md"],
    "incident",
  ),
  run: (ctx) => {
    const { registered, unregistered, noDeny, pathMismatch } =
      classifyDenyRegistration(ctx.agents);

    if (unregistered.length > 0 || pathMismatch.length > 0) {
      return buildDenyRegistrationFailure(
        ctx.agents,
        registered,
        unregistered,
        noDeny,
        pathMismatch,
      );
    }
    const findings = [
      ...registered.map(
        (id) =>
          `${id}: both policy hooks registered as ${findAgent(ctx.agents, id)?.agent.hookEvents?.preTool ?? "pre-tool"} hooks`,
      ),
      ...noDeny.map(
        (id) => `${id}: no deny mechanism (registration check skipped)`,
      ),
    ];
    return pass(
      findings.length > 0 ? findings : ["No agents with deny hooks to check"],
      denyRegistrationDetails(ctx.agents, unregistered, noDeny, pathMismatch),
    );
  },
};

/** Rule tool prefixes Claude Code warns about at launch and never enforces. */
const STALE_RULE_FORMS = new Map([
  ["MultiEdit", "removed tool - folded into Edit"],
  ["Write", "unmatched rule form - Edit(path) covers file edits"],
  ["NotebookEdit", "unmatched rule form - Edit(path) covers file edits"],
  ["Glob", "unmatched rule form - Read(path) covers file reads"],
]);

/** Permission arrays a Claude-style settings file can carry rules in. */
const PERMISSION_RULE_ARRAYS = ["deny", "allow", "ask"] as const;

/**
 * Explain why one rule string uses a stale form, or null when it is matched.
 *
 * @param entry - A single permission rule string such as `Write(pattern)`.
 * @returns The stale-form reason, or null for valid tools (Bash, Read, Edit,
 *   WebFetch, mcp__*) and non-rule strings.
 */
function staleRuleReason(entry: string): string | null {
  const tool = entry.match(/^([A-Za-z]+)\(/u)?.[1];
  return (tool && STALE_RULE_FORMS.get(tool)) ?? null;
}

/** Convert one permission entry to structured stale evidence when applicable. */
function staleRuleDetail(
  arrayName: (typeof PERMISSION_RULE_ARRAYS)[number],
  entry: unknown,
): HarnessPermissionRuleDetail | null {
  if (typeof entry !== "string") return null;
  const tool = entry.match(/^([A-Za-z]+)\(/u)?.[1];
  const reason = staleRuleReason(entry);
  if (!reason || !tool) return null;
  return {
    array: arrayName,
    rule: entry,
    tool,
    reason,
    display: `${arrayName}: ${entry} (${reason})`,
  };
}

/**
 * Collect permission rules whose tool prefix the agent will never match.
 *
 * Stale forms warn at launch and enforce nothing, so a settings file can look
 * protective while the rule is dead config. Non-string entries are skipped.
 *
 * @param parsed - Parsed settings JSON from the agent settings facts.
 * @returns Structured rule records with a display fallback for text renderers.
 */
function collectStaleSettingsRules(
  parsed: unknown,
): HarnessPermissionRuleDetail[] {
  if (!parsed || typeof parsed !== "object") return [];
  const perms = (parsed as Record<string, unknown>).permissions;
  if (!perms || typeof perms !== "object") return [];
  const stale: HarnessPermissionRuleDetail[] = [];
  for (const arrayName of PERMISSION_RULE_ARRAYS) {
    const rules = (perms as Record<string, unknown>)[arrayName];
    if (!Array.isArray(rules)) continue;
    for (const entry of rules) {
      const detail = staleRuleDetail(arrayName, entry);
      if (detail) stale.push(detail);
    }
  }
  return stale;
}

/** The attribution values setup writes for Claude, with what a different value means for the user. */
const CLAUDE_ATTRIBUTION: readonly (readonly [
  string,
  string | boolean,
  string,
])[] = [
  ["commit", "", 'is not "", so Claude adds a co-author line to commits'],
  [
    "pr",
    "",
    'is not "", so Claude adds attribution to pull request descriptions',
  ],
  ["sessionUrl", false, "is not false, so Claude adds a session link"],
];
const ATTRIBUTION_RECOMMENDATION =
  "Disable Claude attribution so commits and pull requests follow the project's commit guidance.";
const ATTRIBUTION_FIX =
  'Merge attribution.commit: "", attribution.pr: "" and attribution.sessionUrl: false into .claude/settings.json, keeping other settings; install preserves existing settings, so it does not add them.';

/**
 * Name each Claude attribution value that differs from what setup writes. Install preserves existing settings, so it never fixes these.
 *
 * @param agentFacts - one audited agent with valid JSON settings
 * @returns one finding per differing value; empty when every value matches or the agent is not Claude
 */
function claudeAttributionGaps(
  agentFacts: AuditContext["agents"][number],
): string[] {
  // Only Claude settings carry these attribution values.
  if (agentFacts.agent.id !== "claude") return [];
  // Settings with no attribution block lack every value, so each one is reported.
  const attribution =
    (
      agentFacts.settings.parsed as {
        attribution?: Record<string, unknown>;
      } | null
    )?.attribution ?? {};
  return CLAUDE_ATTRIBUTION.filter(
    ([key, value]) => attribution[key] !== value,
  ).map(
    ([key, , consequence]) =>
      `claude: ${agentFacts.agent.settingsFile} attribution.${key} ${consequence}`,
  );
}

/**
 * Build the advice for a failing settings check. Each kind of gap brings its own advice, so a settings file with only one kind is not
 * told about the other.
 *
 * @param staleTools - tool names of inert permission rule forms found; empty when none
 * @param hasAttributionGaps - whether any Claude attribution value differs from what setup writes
 * @returns the recommendations and fixes to show, in that order of gap kind
 */
function settingsGapAdvice(
  staleTools: ReadonlySet<string>,
  hasAttributionGaps: boolean,
): { recommendations: string[]; fixes: string[] } {
  const recommendations: string[] = [];
  const fixes: string[] = [];
  // Inert rule forms get the review advice that names the forms found.
  if (staleTools.size > 0) {
    const staleForms = [...staleTools].map((tool) => `${tool}(...)`).join(", ");
    const formLabel = staleTools.size === 1 ? "form" : "forms";
    recommendations.push(
      `Claude Code accepts but does not consult the ${staleForms} permission rule ${formLabel} reported here; treat them as inert configuration, not enforcement.`,
    );
    fixes.push(
      "Review the reported inert rules with the project owner. An approved install normalizes or removes stale deny rules and prints the changes, but preserves allow and ask arrays verbatim. Review those separately: activating an inert allow or ask rule changes its meaning.",
    );
  }
  // Differing attribution values get the merge instruction, because install preserves existing settings and never sets them.
  if (hasAttributionGaps) {
    recommendations.push(ATTRIBUTION_RECOMMENDATION);
    fixes.push(ATTRIBUTION_FIX);
  }
  return { recommendations, fixes };
}

const settingsRulesMatched: HarnessCheck = {
  id: "settings-rules-matched",
  name: "Permission rules use forms the agent matches",
  concern: "constraints",
  type: "advisory",
  failureImpact: "score-only",
  provenance: {
    source_type: "vendor_docs",
    source_urls: ["https://code.claude.com/docs/en/permissions"],
    verified_on: "2026-08-16",
    normative_level: "BEST_PRACTICE",
    evidence_paths: ["docs/harness-audit.md", "docs/audit-checks.md"],
  },
  /** Return true when no selected agent keeps permission rules in JSON, so an unchecked agent earns no credit. */
  skip: (ctx) =>
    !ctx.agents.some(({ agent }) => agent.settingsFile?.endsWith(".json")),
  /** Run the Permission rules use forms the agent matches check. */
  run: (ctx) => {
    const findings: string[] = [];
    const failures: string[] = [];
    const denyMatrix: NonNullable<HarnessCheckDetails["denyMatrix"]> = [];
    const staleTools = new Set<string>();
    let hasAttributionGaps = false;
    let eligible = 0;
    for (const agentFacts of ctx.agents) {
      const settingsFile = agentFacts.agent.settingsFile;
      // Only Claude-style JSON settings carry Tool(pattern) permission rules;
      // Codex TOML profiles use a glob = "deny" grammar with no tool prefix.
      if (!settingsFile || !settingsFile.endsWith(".json")) continue;
      if (!agentFacts.settings.valid) continue;
      eligible += 1;
      const stale = collectStaleSettingsRules(agentFacts.settings.parsed);
      for (const rule of stale) staleTools.add(rule.tool);
      denyMatrix.push({
        agent: agentFacts.agent.id,
        missingPatterns: [],
        extraPatterns: stale,
        hookRegistered: agentFacts.hooks.denyIsRegistered,
      });
      if (stale.length === 0) {
        findings.push(
          `${agentFacts.agent.id}: managed ${settingsFile} permission rules use matched forms`,
        );
      } else {
        failures.push(
          `${agentFacts.agent.id}: ${stale.length} permission rule(s) the agent never matches - ${stale.map((rule) => rule.display).join("; ")}`,
        );
      }
      const attributionGaps = claudeAttributionGaps(agentFacts);
      // An attribution value that differs from what setup writes is a second score-only gap in the same settings file.
      if (attributionGaps.length > 0) {
        hasAttributionGaps = true;
        failures.push(...attributionGaps);
      }
    }
    if (eligible === 0) {
      return pass(["No agents with JSON permission-rule settings to check"], {
        denyMatrix,
      });
    }
    if (failures.length === 0) return pass(findings, { denyMatrix });
    const advice = settingsGapAdvice(staleTools, hasAttributionGaps);
    return fail(failures, advice.recommendations, advice.fixes, {
      denyMatrix,
    });
  },
};

export const CONSTRAINTS_CHECKS: HarnessCheck[] = [
  denyCoversSecrets,
  denyBlocksDangerous,
  denyBlocksPipeToShell,
  denyHookRegistered,
  settingsRulesMatched,
];
