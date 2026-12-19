/**
 * Verification concern: Can the agent verify its own work honestly? 4 checks: hooks-registered, commit-guidance, evidence-before-claims,
 * post-turn-hook-integrity.
 */
import type {
  AuditContext,
  HarnessCheck,
  HarnessCheckDetails,
} from "../types.js";
import type { CheckEvidence } from "../provenance-types.js";
import { pass, fail } from "./helpers.js";

const VERIFIED_ON = "2026-04-18";
const EVIDENCE_BEFORE_CLAIMS_VERIFIED_ON = "2026-05-16";
const RED_FLAGS_SECTION = "Hallucination red-flags";
const RED_FLAG_CLAUSES = [
  "Checks passed",
  "Completion",
  "Fix verification",
  "Hedged claims",
] as const;
const RATIONALISATIONS_PATH = ".goat-flow/skill-docs/skill-preamble.md";
const RATIONALISATIONS_HEADING = "Rationalisations to reject";

/**
 * Build the per-agent evidence table behind one verification check, so a user sees exactly which runner is missing what.
 *
 * @param ctx - audit context supplying the agents in scope
 * @param reasonForAgent - callback returning the reason, and any expected and actual values, for one agent
 * @returns the details shown beside the check result
 */
function verificationDetails(
  ctx: AuditContext,
  reasonForAgent: (agent: AuditContext["agents"][number]) => {
    reason: string;
    expected?: string;
    actual?: string;
  },
): HarnessCheckDetails {
  return {
    verification: ctx.agents.map((agent) => ({
      agent: agent.agent.id,
      ...reasonForAgent(agent),
    })),
  };
}

type AgentFacts = AuditContext["agents"][number];

/**
 * Detect the universal safety hook that is helpful but not full project validation.
 * Use when audit output needs to explain why a user sees partial post-turn evidence.
 *
 * @param agentFacts - agent audit facts; missing post-turn path means no safety hook is installed
 * @returns `true` when the registered hook is `post-turn-safety.mjs` or its legacy Bash entrypoint, otherwise `false`
 */
function isPostTurnSafetyHook(agentFacts: AgentFacts): boolean {
  return /post-turn-safety\.(?:mjs|sh)$/u.test(
    agentFacts.hooks.postTurnRegisteredPath ?? "",
  );
}

/**
 * Explain the post-turn hook state shown in verification audit details.
 * Use when a user opens harness evidence and needs to know whether validation runs after a turn.
 *
 * @param agentFacts - agent audit facts; absent hook fields become missing or not-applicable user messages
 * @returns reason plus expected/actual labels for the audit details table
 */
function postTurnHookReason(agentFacts: AgentFacts): {
  reason: string;
  expected?: string;
  actual?: string;
} {
  // Unsupported agents should not look broken for a hook event they cannot run.
  if (agentFacts.agent.supportsPostTurnHook === false) {
    return {
      reason: "post-turn hook not applicable",
      expected: "agent supports a post-turn hook event",
      actual: "no post-turn hook event",
    };
  }

  // Missing hooks leave users without post-turn verification evidence.
  if (!agentFacts.hooks.postTurnExists) {
    return {
      reason: "post-turn hook missing",
      expected: "universal safety guard or meaningful validation",
      actual: "missing",
    };
  }

  // A hook without validation can only provide support evidence, not a reliable verification gate.
  if (!agentFacts.hooks.postTurnHasValidation) {
    // The safety hook is useful, so the UI distinguishes it from an empty custom hook.
    if (isPostTurnSafetyHook(agentFacts)) {
      return {
        reason:
          "post-turn safety guard installed; project validation not configured",
        expected: "universal safety guard or opt-in project validation",
        actual: "safety guard only",
      };
    }
    return {
      reason: "post-turn hook has no validation logic",
      expected: "meaningful validation",
      actual: "no validation logic",
    };
  }

  // Hooks that hide failures make the user-visible verification signal advisory only.
  if (agentFacts.hooks.postTurnSwallowsFailures) {
    return {
      reason: "post-turn hook always exits 0",
      expected: "validation failures are reported",
      actual: "always exits 0",
    };
  }

  return {
    reason: "post-turn hook reports failures honestly",
    expected: "validation failures are reported",
    actual: "honest failure reporting",
  };
}

/**
 * Judge one agent's post-turn hook and reports what the user needs to fix, separating a missing hook from a safety-only one.
 *
 * @param agentFacts - facts for the agent being judged
 * @param findings - findings appended to in place
 * @param safetyOnlyAgents - agents recorded as carrying safety coverage only, appended to in place
 * @returns true when this agent has complete post-turn coverage
 */
function collectPostTurnHookFinding(
  agentFacts: AgentFacts,
  findings: string[],
  safetyOnlyAgents: string[],
): boolean {
  if (agentFacts.agent.supportsPostTurnHook === false) return false;
  if (!agentFacts.hooks.postTurnExists) return false;

  if (agentFacts.hooks.postTurnHasValidation) {
    findings.push(`${agentFacts.agent.id}: post-turn hook runs validation`);
  } else if (isPostTurnSafetyHook(agentFacts)) {
    findings.push(
      `${agentFacts.agent.id}: post-turn safety guard installed (not project validation)`,
    );
    safetyOnlyAgents.push(agentFacts.agent.id);
  } else {
    findings.push(
      `${agentFacts.agent.id}: post-turn hook has no validation logic`,
    );
  }

  if (agentFacts.hooks.postTurnSwallowsFailures) {
    findings.push(
      `${agentFacts.agent.id}: post-turn hook always exits 0 (advisory mode)`,
    );
  } else if (agentFacts.hooks.postTurnHasValidation) {
    findings.push(
      `${agentFacts.agent.id}: post-turn hook reports failures honestly`,
    );
  }
  return true;
}

/**
 * Classify post-turn findings that block trustworthy verification.
 * Use when audit needs to decide whether the user can rely on post-turn checks.
 * Invariant: phrases must stay aligned with `collectPostTurnHookFinding` output.
 *
 * @param finding - rendered finding text; empty text means there is no blocking post-turn evidence
 * @returns `true` when the finding describes missing validation or swallowed failures
 */
function isBlockingPostTurnHookFinding(finding: string): boolean {
  return (
    finding.includes("no validation logic") ||
    finding.includes("always exits 0")
  );
}

/** Return the verification provenance. */
function verificationProvenance(
  type: HarnessCheck["type"],
  paths: string[],
  sourceType: CheckEvidence["source_type"] = "spec",
  verifiedOn = VERIFIED_ON,
): CheckEvidence {
  return {
    source_type: sourceType,
    source_urls: [],
    verified_on: verifiedOn,
    normative_level:
      type === "integrity"
        ? "MUST"
        : type === "advisory"
          ? "SHOULD"
          : "BEST_PRACTICE",
    evidence_paths: paths,
  };
}

const hooksRegistered: HarnessCheck = {
  id: "hooks-registered",
  name: "Post-turn hook registration and file match",
  concern: "verification",
  type: "integrity",
  evidenceKind: "structural",
  provenance: verificationProvenance(
    "integrity",
    [
      "docs/harness-audit.md",
      ".goat-flow/learning-loop/footguns/hook-installation.md",
      ".goat-flow/learning-loop/footguns/auditor.md",
    ],
    "incident",
  ),
  /** Run the post-turn hook registration and file presence check. */
  run: (ctx) => {
    const findings: string[] = [];
    const recs: string[] = [];
    const fixes: string[] = [];
    let hasHookRegistrationMismatch = false;
    const details = verificationDetails(ctx, (agentFacts) => {
      if (
        agentFacts.hooks.postTurnRegistered &&
        !agentFacts.hooks.postTurnExists
      ) {
        return {
          reason: "post-turn hook registered but file missing",
          expected: "registered post-turn hook file exists",
          actual: "registered without file",
        };
      }
      if (
        agentFacts.hooks.postTurnExists &&
        !agentFacts.hooks.postTurnRegistered
      ) {
        return {
          reason: "post-turn hook file exists but is not registered",
          expected: "existing post-turn hook is registered",
          actual: "file present, registration missing",
        };
      }
      return {
        reason: "post-turn hook registration and file presence match",
        expected: "post-turn registration and file presence match",
        actual: agentFacts.hooks.postTurnRegistered
          ? "registered and file present"
          : "neither registered nor present",
      };
    });
    for (const agentFacts of ctx.agents) {
      if (
        agentFacts.hooks.postTurnRegistered &&
        !agentFacts.hooks.postTurnExists
      ) {
        findings.push(
          `${agentFacts.agent.id}: post-turn hook registered but file missing`,
        );
        recs.push("Create the registered post-turn hook file");
        fixes.push(
          `Create the post-turn hook file at the path specified in ${agentFacts.agent.settingsFile}.`,
        );
        hasHookRegistrationMismatch = true;
      }
      if (
        agentFacts.hooks.postTurnExists &&
        !agentFacts.hooks.postTurnRegistered
      ) {
        findings.push(
          `${agentFacts.agent.id}: post-turn hook file exists but not registered`,
        );
        recs.push("Register the post-turn hook in agent settings");
        fixes.push(
          `Register the post-turn hook in ${agentFacts.agent.settingsFile}.`,
        );
        hasHookRegistrationMismatch = true;
      }
    }
    if (hasHookRegistrationMismatch)
      return fail(findings, recs, fixes, details);
    return pass(
      ["Post-turn hook registration and file presence match"],
      details,
    );
  },
};

const commitGuidance: HarnessCheck = {
  id: "commit-guidance",
  name: "Commit guidance present",
  concern: "verification",
  type: "advisory",
  evidenceKind: "structural",
  provenance: verificationProvenance("advisory", [
    "docs/harness-audit.md",
    "docs/coding-standards/git-commit-message.md",
  ]),
  skip: (ctx) => !ctx.fs.exists(".git"),
  /** Run the Commit guidance present check. */
  run: (ctx) => {
    const guidance = ctx.facts.shared.gitCommitInstructions;
    const details = verificationDetails(ctx, () => ({
      reason: guidance.exists
        ? "commit guidance present"
        : guidance.misplacedPaths.length > 0
          ? "commit guidance misplaced"
          : "commit guidance missing",
      expected: guidance.requiredPath,
      actual:
        guidance.path ??
        (guidance.misplacedPaths.length > 0
          ? guidance.misplacedPaths.join(", ")
          : "missing"),
    }));
    if (guidance.exists) {
      return pass([`Commit guidance found at ${guidance.path}`], details);
    }
    if (guidance.misplacedPaths.length > 0) {
      return fail(
        [`Commit guidance belongs at ${guidance.requiredPath}`],
        [`Move commit conventions to ${guidance.requiredPath}`],
        [
          `Create ${guidance.requiredPath} and move or copy the content from ${guidance.misplacedPaths.join(", ")}.`,
        ],
        details,
      );
    }
    return fail(
      ["No commit guidance detected"],
      [`Add commit conventions to ${guidance.requiredPath}`],
      [`Create ${guidance.requiredPath} with this project's commit rules.`],
      details,
    );
  },
};

/** Return unique manifest-backed instruction file paths for this project. */
function instructionFilePaths(ctx: AuditContext): string[] {
  const paths = new Set<string>();
  for (const agent of Object.values(ctx.structure.agents)) {
    if (agent.instruction_file) paths.add(agent.instruction_file);
  }
  for (const agentFacts of ctx.agents) {
    paths.add(agentFacts.agent.instructionFile);
  }
  return [...paths];
}

/** Return the text following the Hallucination red-flags section marker. */
function redFlagsSection(content: string): string | null {
  const match = content.match(
    /^\s*(?:#{1,6}\s*)?(?:\*\*)?Hallucination red-flags:?(?:\*\*)?\s*$/imu,
  );
  if (!match || match.index === undefined) return null;
  return content.slice(match.index + match[0].length);
}

/** Return true when a red-flags section names one stable clause anchor. */
function hasClause(section: string, clause: string): boolean {
  return new RegExp(`\\b${clause}\\b`, "iu").test(section);
}

/** Return true when the rationalisations pointer appears as a single paragraph. */
function hasRationalisationsPointer(section: string): boolean {
  return section
    .split(/\r?\n\s*\r?\n/u)
    .some(
      (paragraph) =>
        paragraph.includes(RATIONALISATIONS_PATH) &&
        paragraph.includes(RATIONALISATIONS_HEADING),
    );
}

/**
 * Build the evidence table for the check that asks whether the agent must show proof before claiming success.
 *
 * @param ctx - audit context supplying the agents in scope
 * @param preambleProblem - what is wrong with the shared preamble; null means that part passed
 * @returns the details shown beside the check result
 */
function evidenceBeforeClaimsDetails(
  ctx: AuditContext,
  preambleProblem: string | null,
): HarnessCheckDetails {
  return verificationDetails(ctx, (af) => {
    const content = ctx.fs.readFile(af.agent.instructionFile);
    if (content === null) {
      return {
        reason: "instruction file missing",
        expected: RED_FLAGS_SECTION,
        actual: "missing",
      };
    }
    const section = redFlagsSection(content);
    if (section === null) {
      return {
        reason: preambleProblem
          ? `missing ${RED_FLAGS_SECTION}; ${preambleProblem}`
          : `missing ${RED_FLAGS_SECTION}`,
        expected: RED_FLAGS_SECTION,
        actual: "section missing",
      };
    }
    const missingClauses = RED_FLAG_CLAUSES.filter(
      (clause) => !hasClause(section, clause),
    );
    const missingPointer = !hasRationalisationsPointer(section);
    const gaps = [
      ...missingClauses.map((clause) => `missing ${clause}`),
      ...(missingPointer ? [`missing ${RATIONALISATIONS_PATH} pointer`] : []),
      ...(preambleProblem ? [preambleProblem] : []),
    ];
    return {
      reason:
        gaps.length > 0
          ? gaps.join("; ")
          : "evidence-before-claims coverage present",
      expected: `${RED_FLAGS_SECTION} plus ${RATIONALISATIONS_HEADING} pointer`,
      actual: gaps.length > 0 ? "incomplete" : "present",
    };
  });
}

/** Metric: present instruction files carry the evidence-before-claims guard. */
const evidenceBeforeClaims: HarnessCheck = {
  id: "evidence-before-claims",
  name: "Evidence-before-claims guard",
  concern: "verification",
  type: "metric",
  evidenceKind: "structural",
  provenance: verificationProvenance(
    "metric",
    [
      "CLAUDE.md",
      RATIONALISATIONS_PATH,
      ".goat-flow/learning-loop/lessons/review-feedback.md",
      ".goat-flow/learning-loop/lessons/agent-behavior.md",
    ],
    "incident",
    EVIDENCE_BEFORE_CLAIMS_VERIFIED_ON,
  ),
  /** Run the Evidence-before-claims guard check. */
  run: (ctx) => {
    const findings: string[] = [];
    const preamble = ctx.fs.readFile(RATIONALISATIONS_PATH);
    let preambleProblem: string | null = null;
    if (preamble === null) {
      preambleProblem = `${RATIONALISATIONS_PATH} missing`;
      findings.push(`${RATIONALISATIONS_PATH}: file missing`);
    } else if (!preamble.includes(RATIONALISATIONS_HEADING)) {
      preambleProblem = `${RATIONALISATIONS_PATH} missing ${RATIONALISATIONS_HEADING}`;
      findings.push(
        `${RATIONALISATIONS_PATH}: missing ${RATIONALISATIONS_HEADING}`,
      );
    }
    const details = evidenceBeforeClaimsDetails(ctx, preambleProblem);

    let presentInstructionFiles = 0;
    for (const path of instructionFilePaths(ctx)) {
      const content = ctx.fs.readFile(path);
      if (content === null) continue;
      presentInstructionFiles++;
      const section = redFlagsSection(content);
      if (section === null) {
        findings.push(`${path}: missing ${RED_FLAGS_SECTION} section`);
        continue;
      }
      const missingClauses = RED_FLAG_CLAUSES.filter(
        (clause) => !hasClause(section, clause),
      );
      if (missingClauses.length > 0) {
        findings.push(
          `${path}: ${RED_FLAGS_SECTION} missing ${missingClauses.join(", ")}`,
        );
      }
      if (!hasRationalisationsPointer(section)) {
        findings.push(
          `${path}: ${RED_FLAGS_SECTION} missing pointer to ${RATIONALISATIONS_PATH} (${RATIONALISATIONS_HEADING})`,
        );
      }
    }

    if (findings.length > 0) {
      return fail(
        findings,
        [
          "Restore the evidence-before-claims red-flags block and rationalisations pointer in every present agent instruction file",
        ],
        [
          `Copy the canonical ${RED_FLAGS_SECTION} clauses and the ${RATIONALISATIONS_HEADING} pointer into each present instruction file; restore ${RATIONALISATIONS_PATH} if it is missing or renamed.`,
        ],
        details,
      );
    }
    if (presentInstructionFiles === 0) {
      return pass(
        ["No agent instruction files present for red-flags coverage"],
        details,
      );
    }
    return pass(
      [
        `${presentInstructionFiles} present instruction file(s) include evidence-before-claims coverage`,
      ],
      details,
    );
  },
};

/** Consolidated: hook validation + honest failure reporting (informational) */
const postTurnHookIntegrity: HarnessCheck = {
  id: "post-turn-hook-integrity",
  name: "Post-turn hook integrity",
  concern: "verification",
  type: "metric",
  evidenceKind: "structural",
  provenance: verificationProvenance("metric", [
    "docs/harness-audit.md",
    ".goat-flow/learning-loop/footguns/hooks.md",
  ]),
  skip: (ctx) =>
    ctx.agents.every(
      (agentFacts) => agentFacts.agent.supportsPostTurnHook === false,
    ) ||
    (ctx.config.config.hooks["post-turn-safety"]?.enabled === false &&
      ctx.agents.every((agentFacts) => !agentFacts.hooks.postTurnExists)),
  /** Run the Post-turn hook integrity check. */
  run: (ctx) => {
    const findings: string[] = [];
    const safetyOnlyAgents: string[] = [];
    let hasPostTurnHook = false;
    const details = verificationDetails(ctx, postTurnHookReason);

    for (const agentFacts of ctx.agents) {
      hasPostTurnHook =
        collectPostTurnHookFinding(agentFacts, findings, safetyOnlyAgents) ||
        hasPostTurnHook;
    }

    if (!hasPostTurnHook) {
      return fail(
        ["No post-turn safety or validation hooks installed"],
        [
          "Install the default post-turn safety guard, or opt into project-specific validation when this project needs automatic post-action checks",
        ],
        undefined,
        details,
      );
    }
    if (findings.some(isBlockingPostTurnHookFinding)) {
      return fail(
        findings,
        [
          "Make post-turn validation hooks run meaningful checks and report failures honestly, or leave them uninstalled",
        ],
        undefined,
        details,
      );
    }
    const result = pass(findings, details);
    // A universal safety guard helps the user, but it is not project-specific validation.
    if (safetyOnlyAgents.length > 0) {
      result.limits = [
        ...(result.limits ?? []),
        `Post-turn safety is universal changed-content scanning only for ${safetyOnlyAgents.join(", ")}; it is a guardrail, not project validation.`,
      ];
    }
    return result;
  },
};

export const VERIFICATION_CHECKS: HarnessCheck[] = [
  hooksRegistered,
  commitGuidance,
  evidenceBeforeClaims,
  postTurnHookIntegrity,
];
