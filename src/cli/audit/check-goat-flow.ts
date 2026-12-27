/**
 * Defines the 16 setup-scope checks shown by `goat-flow audit`.
 *
 * Use them to tell a project owner whether required learning-loop, workspace, skill, config, and hook surfaces are structurally usable and
 * version-current.
 * These checks inspect the selected project but never execute its application.
 */
import type { AuditContext, AuditFailure, BuildCheck } from "./types.js";
import type { CheckEvidence } from "./provenance-types.js";
import { AUDIT_VERSION } from "../constants.js";
import type { GoatFlowConfig } from "../config/types.js";
import { parsePolicyChoices } from "../../../workflow/hooks/hook-policy-state.cjs";
import { listHookSpecs } from "../server/hooks-registry.js";
import { readManifestJson } from "../manifest/manifest-json.js";
import {
  INTERMEDIATE_UPGRADE_VERSION,
  needsIntermediateUpgrade,
  projectIsAheadOfCli,
} from "../version-compare.js";
import {
  instructionRouterReferencesPath,
  missingSkillReferenceInstructionRequirements,
  presentInstructionFiles,
  standalonePlaybookContractFailure,
  STANDALONE_PLAYBOOK_FILES,
  textReferencesProjectPath,
} from "./skill-docs-contract.js";
import { PINNED_GOAT_FLOW_INVOCATION } from "../advised-command.js";

const VERIFIED_ON = "2026-05-03";
const SECURITY_POLICY_PATH = ".goat-flow/security-policy.md";
const CODE_MAP_PATH = ".goat-flow/code-map.md";

/** Return the setup spec provenance. */
function setupSpecProvenance(paths: string[]): CheckEvidence {
  return {
    source_type: "spec",
    source_urls: [],
    verified_on: VERIFIED_ON,
    normative_level: "MUST",
    evidence_paths: paths,
  };
}

// Paths covered by named checks - excluded from the catch-all.
// config.yaml is also excluded (covered by config-parses).
const NAMED_PATHS = new Set([
  ".goat-flow/learning-loop/lessons/",
  ".goat-flow/learning-loop/lessons/README.md",
  ".goat-flow/learning-loop/footguns/",
  ".goat-flow/learning-loop/footguns/README.md",
  ".goat-flow/architecture.md",
  ".goat-flow/code-map.md",
  ".goat-flow/glossary.md",
  ".goat-flow/learning-loop/patterns/README.md",
  ".goat-flow/learning-loop/decisions/",
  ".goat-flow/learning-loop/decisions/README.md",
  ".goat-flow/logs/sessions/",
  ".goat-flow/plans/",
  ".goat-flow/plans/.gitignore",
  ".goat-flow/plans/README.md",
  ".goat-flow/scratchpad/",
  ".goat-flow/scratchpad/.gitignore",
  ".goat-flow/scratchpad/README.md",
  ".goat-flow/skill-docs/",
  ".goat-flow/skill-docs/README.md",
  ".goat-flow/skill-docs/skill-preamble.md",
  ".goat-flow/skill-docs/skill-conventions.md",
  ".goat-flow/skill-docs/playbooks/",
  ".goat-flow/skill-docs/playbooks/README.md",
  ...STANDALONE_PLAYBOOK_FILES,
  ".goat-flow/skill-docs/skill-quality-testing/",
  ".goat-flow/skill-docs/skill-quality-testing/README.md",
  ".goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md",
  ".goat-flow/skill-docs/skill-quality-testing/adversarial-framing.md",
  ".goat-flow/skill-docs/skill-quality-testing/deployment.md",
  ".goat-flow/hooks/",
  ".goat-flow/hooks/deny-dangerous.mjs",
  ".goat-flow/hooks/deny-git-mutations.mjs",
  ".goat-flow/hooks/policy-evaluation.mjs",
  ".goat-flow/hooks/gruff-code-quality.mjs",
  ".goat-flow/hooks/post-turn-safety.mjs",
  ".goat-flow/hooks/deny-dangerous/",
  ".goat-flow/hooks/deny-dangerous/patterns-shell.mjs",
  ".goat-flow/hooks/deny-dangerous/patterns-paths.mjs",
  ".goat-flow/hooks/deny-dangerous/patterns-writes.mjs",
  ".goat-flow/hooks/policy-corpus.mjs",
  ".goat-flow/config.yaml",
]);

// Optional exclusions from the manifest catch-all setup gate.
const EXCLUDED_MANIFEST_PATHS = new Set<string>();

const REQUIRED_SKILL_DOC_FILES = [
  // Meta references
  ".goat-flow/skill-docs/README.md",
  ".goat-flow/skill-docs/skill-preamble.md",
  ".goat-flow/skill-docs/skill-conventions.md",
  // Standalone playbooks
  ".goat-flow/skill-docs/playbooks/README.md",
  ...STANDALONE_PLAYBOOK_FILES,
  ".goat-flow/skill-docs/skill-quality-testing/README.md",
  ".goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md",
  ".goat-flow/skill-docs/skill-quality-testing/adversarial-framing.md",
  ".goat-flow/skill-docs/skill-quality-testing/deployment.md",
];

// Effective (non-comment) lines the goat-flow-gitignore template installs into `.goat-flow/.gitignore`: the ignore-everything default, every
// re-include of a committed surface, the `**/logs/*/*/` guard, and the local-log content ignores. Slash-containing rules carry a `**/` prefix
// because ignore-aware search tools (Claude Code's embedded ugrep) match anchored rules against the operand-prefixed path and would otherwise
// hide the committed subtrees; Git treats both spellings alike here, and test/integration/gitignore-shape.test.ts pins its decisions.
// Stale installs silently hide committed docs, hook policy, top-level guides, or workspace anchors from git even though the files exist on disk.
//
// Keep in sync with workflow/setup/reference/goat-flow-gitignore - a parity test derives the expected list from that template, so drift fails CI.
export const REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS = [
  "*",
  "!.gitignore",
  "!config.yaml",
  "!architecture.md",
  "!code-map.md",
  "!glossary.md",
  "!security-policy.md",
  "!learning-loop/",
  "!**/learning-loop/**",
  "!skill-docs/",
  "!**/skill-docs/**",
  "!hooks/",
  "!**/hooks/**",
  "!plans/",
  "!**/plans/**",
  "!scratchpad/",
  "!**/scratchpad/**",
  "**/state/",
  "**/logs/*/*/",
  "!logs/",
  "!**/logs/sessions/",
  "!**/logs/sessions/.gitkeep",
  "**/logs/sessions/*.md",
  "!**/logs/sessions/README.md",
  "!**/logs/quality/",
  "**/logs/quality/*.json",
  "**/logs/quality/*.md",
  "!**/logs/quality/README.md",
  "!**/logs/events/",
  "**/logs/events/*.jsonl",
  "!**/logs/events/README.md",
  "!**/logs/critiques/",
  "**/logs/critiques/*.md",
  "!**/logs/critiques/README.md",
  "!**/logs/review/",
  "**/logs/review/*.txt",
  "**/logs/review/*.json",
  "**/logs/review/*.md",
  "!**/logs/review/README.md",
  "!**/logs/security/",
  "**/logs/security/*.md",
  "**/logs/security/*.json",
  "!**/logs/security/README.md",
];

// === Named structure checks ===

const lessons: BuildCheck = {
  id: "lessons",
  name: "Lessons",
  scope: "setup",
  provenance: setupSpecProvenance([
    "workflow/manifest.json",
    ".goat-flow/architecture.md",
  ]),
  /** Run the Lessons check. */
  run: (ctx) => {
    const missing: string[] = [];
    if (!ctx.fs.exists(".goat-flow/learning-loop/lessons"))
      missing.push(".goat-flow/learning-loop/lessons/");
    if (!ctx.fs.exists(".goat-flow/learning-loop/lessons/README.md"))
      missing.push(".goat-flow/learning-loop/lessons/README.md");
    if (missing.length === 0) return null;
    return {
      check: "Lessons",
      message: `Missing: ${missing.join(", ")}`,
      evidence: missing[0],
      howToFix: `Create lessons directory by running \`${PINNED_GOAT_FLOW_INVOCATION} setup\` or \`mkdir -p .goat-flow/learning-loop/lessons\`.`,
    };
  },
};

const footguns: BuildCheck = {
  id: "footguns",
  name: "Footguns",
  scope: "setup",
  provenance: setupSpecProvenance([
    "workflow/manifest.json",
    ".goat-flow/architecture.md",
  ]),
  /** Run the Footguns check. */
  run: (ctx) => {
    const missing: string[] = [];
    if (!ctx.fs.exists(".goat-flow/learning-loop/footguns"))
      missing.push(".goat-flow/learning-loop/footguns/");
    if (!ctx.fs.exists(".goat-flow/learning-loop/footguns/README.md"))
      missing.push(".goat-flow/learning-loop/footguns/README.md");
    if (missing.length === 0) return null;
    return {
      check: "Footguns",
      message: `Missing: ${missing.join(", ")}`,
      evidence: missing[0],
      howToFix: `Create footguns directory by running \`${PINNED_GOAT_FLOW_INVOCATION} setup\` or \`mkdir -p .goat-flow/learning-loop/footguns\`.`,
    };
  },
};

const architecture: BuildCheck = {
  id: "architecture",
  name: "Architecture",
  scope: "setup",
  evidenceKind: "structural",
  provenance: setupSpecProvenance([
    "workflow/manifest.json",
    "workflow/setup/04-architecture-code-map.md",
  ]),
  /** Run the Architecture check. */
  run: (ctx) => {
    if (ctx.fs.exists(".goat-flow/architecture.md")) return null;
    return {
      check: "Architecture",
      message: "Missing: .goat-flow/architecture.md",
      evidence: ".goat-flow/architecture.md",
      howToFix: `Create .goat-flow/architecture.md by running \`${PINNED_GOAT_FLOW_INVOCATION} setup\`.`,
    };
  },
};

const codeMap: BuildCheck = {
  id: "code-map",
  name: "Code map",
  scope: "setup",
  evidenceKind: "structural",
  provenance: setupSpecProvenance([
    "workflow/manifest.json",
    "workflow/setup/04-architecture-code-map.md",
  ]),
  /** Run the Code map check. */
  run: (ctx) => {
    if (ctx.fs.exists(".goat-flow/code-map.md")) return null;
    return {
      check: "Code map",
      message: "Missing: .goat-flow/code-map.md",
      evidence: ".goat-flow/code-map.md",
      howToFix: `Create .goat-flow/code-map.md by running \`${PINNED_GOAT_FLOW_INVOCATION} setup\`.`,
    };
  },
};

const glossary: BuildCheck = {
  id: "glossary",
  name: "Glossary",
  scope: "setup",
  evidenceKind: "structural",
  provenance: setupSpecProvenance([
    "workflow/manifest.json",
    ".goat-flow/architecture.md",
  ]),
  /** Run the Glossary check. */
  run: (ctx) => {
    if (ctx.fs.exists(".goat-flow/glossary.md")) return null;
    return {
      check: "Glossary",
      message: "Missing: .goat-flow/glossary.md",
      evidence: ".goat-flow/glossary.md",
      howToFix: `Create .goat-flow/glossary.md by running \`${PINNED_GOAT_FLOW_INVOCATION} setup\`.`,
    };
  },
};

const patterns: BuildCheck = {
  id: "patterns",
  name: "Patterns",
  scope: "setup",
  provenance: setupSpecProvenance([
    "workflow/manifest.json",
    ".goat-flow/architecture.md",
  ]),
  /** Run the Patterns check. */
  run: (ctx) => {
    if (ctx.fs.exists(".goat-flow/learning-loop/patterns/README.md"))
      return null;
    return {
      check: "Patterns",
      message: "Missing: .goat-flow/learning-loop/patterns/README.md",
      evidence: ".goat-flow/learning-loop/patterns/README.md",
      howToFix: `Create .goat-flow/learning-loop/patterns/ directory by running \`${PINNED_GOAT_FLOW_INVOCATION} setup\`.`,
    };
  },
};

const decisions: BuildCheck = {
  id: "decisions",
  name: "Decisions",
  scope: "setup",
  provenance: setupSpecProvenance([
    "workflow/manifest.json",
    ".goat-flow/architecture.md",
  ]),
  /** Run the Decisions check. */
  run: (ctx) => {
    const missing: string[] = [];
    if (!ctx.fs.exists(".goat-flow/learning-loop/decisions"))
      missing.push(".goat-flow/learning-loop/decisions/");
    if (!ctx.fs.exists(".goat-flow/learning-loop/decisions/README.md"))
      missing.push(".goat-flow/learning-loop/decisions/README.md");
    if (missing.length === 0) return null;
    return {
      check: "Decisions",
      message: `Missing: ${missing.join(", ")}`,
      evidence: missing[0],
      howToFix: `Create decisions directory by running \`${PINNED_GOAT_FLOW_INVOCATION} setup\` or \`mkdir -p .goat-flow/learning-loop/decisions\`.`,
    };
  },
};

const sessionLogs: BuildCheck = {
  id: "session-logs",
  name: "Session logs",
  scope: "setup",
  provenance: setupSpecProvenance([
    "workflow/manifest.json",
    ".goat-flow/architecture.md",
  ]),
  /** Run the Session logs check. */
  run: (ctx) => {
    // A user needs a real readable directory; a same-named file cannot preserve session continuity.
    if (
      ctx.fs.exists(".goat-flow/logs/sessions") &&
      ctx.fs.isReadableDirectory(".goat-flow/logs/sessions")
    ) {
      return null;
    }
    return {
      check: "Session logs",
      message: "Missing or unusable: .goat-flow/logs/sessions/",
      evidence: ".goat-flow/logs/sessions/",
      howToFix: `Ensure .goat-flow/logs/sessions/ is a readable directory, then run \`${PINNED_GOAT_FLOW_INVOCATION} setup\` if it is missing.`,
    };
  },
};

const plans: BuildCheck = {
  id: "plans",
  name: "Plans",
  scope: "setup",
  provenance: setupSpecProvenance([
    "workflow/manifest.json",
    ".goat-flow/architecture.md",
    ".goat-flow/plans/README.md",
  ]),
  /** Run the Plans check. */
  run: (ctx) => {
    const missing: string[] = [];

    // A file named `plans` cannot hold the local milestones a user expects to resume.
    if (
      !ctx.fs.exists(".goat-flow/plans") ||
      !ctx.fs.isReadableDirectory(".goat-flow/plans")
    ) {
      missing.push(".goat-flow/plans/");
    }
    if (!ctx.fs.exists(".goat-flow/plans/.gitignore"))
      missing.push(".goat-flow/plans/.gitignore");
    if (!ctx.fs.exists(".goat-flow/plans/README.md"))
      missing.push(".goat-flow/plans/README.md");
    if (missing.length === 0) return null;
    return {
      check: "Plans",
      message: `Missing: ${missing.join(", ")}`,
      evidence: missing[0],
      howToFix: `Create plans directory by running \`${PINNED_GOAT_FLOW_INVOCATION} setup\`. README.md signals the dir is local-session-state by design.`,
    };
  },
};

const scratchpad: BuildCheck = {
  id: "scratchpad",
  name: "Scratchpad",
  scope: "setup",
  provenance: setupSpecProvenance([
    "workflow/manifest.json",
    ".goat-flow/architecture.md",
    ".goat-flow/scratchpad/README.md",
  ]),
  /** Run the Scratchpad check. */
  run: (ctx) => {
    const missing: string[] = [];
    if (!ctx.fs.exists(".goat-flow/scratchpad"))
      missing.push(".goat-flow/scratchpad/");
    if (!ctx.fs.exists(".goat-flow/scratchpad/.gitignore"))
      missing.push(".goat-flow/scratchpad/.gitignore");
    if (!ctx.fs.exists(".goat-flow/scratchpad/README.md"))
      missing.push(".goat-flow/scratchpad/README.md");
    if (missing.length === 0) return null;
    return {
      check: "Scratchpad",
      message: `Missing: ${missing.join(", ")}`,
      evidence: missing[0],
      howToFix: `Create scratchpad directory by running \`${PINNED_GOAT_FLOW_INVOCATION} setup\`. README.md signals the dir is local WIP by design.`,
    };
  },
};

const gitignorePreview = `Preview \`${PINNED_GOAT_FLOW_INVOCATION} install . --agent <id> --dry-run\`.`;

const goatFlowGitignoreContent: BuildCheck = {
  id: "goat-flow-gitignore",
  name: "goat-flow gitignore exceptions",
  scope: "setup",
  provenance: setupSpecProvenance([
    "workflow/setup/reference/goat-flow-gitignore",
  ]),
  /** Run the goat-flow gitignore exceptions check. */
  run: (ctx) => {
    if (!ctx.fs.exists(".goat-flow/.gitignore")) {
      return {
        check: "goat-flow gitignore exceptions",
        message: "Missing: .goat-flow/.gitignore",
        evidence: ".goat-flow/.gitignore",
        howToFix: `${gitignorePreview} For an added file, rerun without \`--dry-run\` after review. For a missing managed file, get owner approval before adding \`--force-path .goat-flow/.gitignore\` to restore it.`,
      };
    }
    const content = ctx.fs.readFile(".goat-flow/.gitignore") ?? "";
    const configuredPatterns = content
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#"));
    const missing = REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS.filter(
      (pattern) => !configuredPatterns.includes(pattern),
    );
    const hasRequiredOrder =
      configuredPatterns.length ===
        REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS.length &&
      REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS.every(
        (pattern, index) => configuredPatterns[index] === pattern,
      );
    if (missing.length === 0 && hasRequiredOrder) return null;
    const mismatch =
      missing.length > 0
        ? `is missing required entries: ${missing.join(", ")}`
        : "does not use the required order; Git applies last-match-wins semantics";
    return {
      check: "goat-flow gitignore exceptions",
      message: `.goat-flow/.gitignore ${mismatch}. Stale gitignores silently hide committed skill docs, hook policy, top-level guides, or workspace anchors from git - or over-commit local-only logs.`,
      evidence: ".goat-flow/.gitignore",
      howToFix: `${gitignorePreview} Review the changes before rerunning without \`--dry-run\`. For local-preserved, merge the template rules with the owner. For a replaceable conflict, get owner approval before adding \`--force-path .goat-flow/.gitignore\`. Recheck the audit before staging files.`,
    };
  },
};

const instructionFileSkillReferencePointer: BuildCheck = {
  id: "instruction-file-skill-docs-pointer",
  name: "Instruction file skill-docs pointer",
  scope: "setup",
  provenance: setupSpecProvenance([
    "workflow/manifest.json",
    "workflow/setup/reference/execution-loop.md",
    "workflow/setup/02-instruction-file.md",
    "workflow/skills/reference/README.md",
    "workflow/skills/playbooks/README.md",
  ]),
  /** Run the Instruction file skill-docs pointer check. */
  run: (ctx) => {
    const missingReferenceFiles = REQUIRED_SKILL_DOC_FILES.filter(
      (path) => !ctx.fs.exists(path),
    );
    if (missingReferenceFiles.length > 0) {
      return {
        check: "Instruction file skill-docs pointer",
        message: `Shared reference/playbook pack is incomplete. Missing: ${missingReferenceFiles.join(", ")}`,
        evidence: missingReferenceFiles[0],
        howToFix: `Refresh with \`${PINNED_GOAT_FLOW_INVOCATION} install . --agent <agent>\`. The index files are load-bearing and must be installed with the shared skill-docs/playbook pack.`,
      };
    }

    const playbookContractFailure = standalonePlaybookContractFailure(ctx);
    // Contract failures explain why installed guidance is unsafe to load.
    if (playbookContractFailure !== null) return playbookContractFailure;

    const missingRequirements = presentInstructionFiles(ctx).flatMap((path) => {
      const content = ctx.fs.readFile(path) ?? "";
      const missing = missingSkillReferenceInstructionRequirements(content);
      return missing.length > 0 ? [`${path} (${missing.join(", ")})`] : [];
    });
    if (missingRequirements.length === 0) return null;

    return {
      check: "Instruction file skill-docs pointer",
      message: `Instruction file(s) missing skill-docs READ rule or Router Table pointer: ${missingRequirements.join(", ")}`,
      evidence: missingRequirements[0]?.replace(/\s+\(.+\)$/, ""),
      howToFix:
        'Append to the existing READ step: "Before declaring any tool or capability unavailable, read the matching playbook in `.goat-flow/skill-docs/playbooks/` (e.g. `browser-use.md`, `page-capture.md`) and run that doc\'s "Availability Check" section verbatim - project-local CLI tools at `~/.local/bin/` are valid; do not conflate "no harness/MCP tool" with "no tool"." Add a Router Table row for tool playbooks: | Skill playbooks (tools) | `.goat-flow/skill-docs/playbooks/` (README.md index; read BEFORE declaring a tool unavailable) |.',
    };
  },
};

// === Catch-all for remaining manifest entries ===

/**
 * Require a present optional security policy to be reachable from cold-start orientation.
 * The package manifest decides whether this policy is an optional goat-flow surface; target projects that did not install it remain valid.
 */
function installedSecurityPolicyDiscoveryFailure(
  ctx: AuditContext,
): AuditFailure | null {
  const optionalFiles = readManifestJson().optional_files;
  if (
    !Object.hasOwn(optionalFiles, SECURITY_POLICY_PATH) ||
    !ctx.fs.exists(SECURITY_POLICY_PATH)
  ) {
    return null;
  }

  const missingPointers: string[] = [];
  // The dedicated code-map check owns absence; this contract owns discoverability once the map exists.
  if (
    ctx.fs.exists(CODE_MAP_PATH) &&
    !textReferencesProjectPath(
      ctx.fs.readFile(CODE_MAP_PATH) ?? "",
      SECURITY_POLICY_PATH,
    )
  ) {
    missingPointers.push(CODE_MAP_PATH);
  }
  // Only installed instruction surfaces are actionable; agent setup checks own absent files.
  for (const instructionPath of presentInstructionFiles(ctx)) {
    const instructionContent = ctx.fs.readFile(instructionPath) ?? "";
    if (
      !instructionRouterReferencesPath(instructionContent, SECURITY_POLICY_PATH)
    ) {
      missingPointers.push(instructionPath);
    }
  }
  if (missingPointers.length === 0) return null;

  return {
    check: "Security policy discovery",
    message: `Installed optional security policy is not discoverable from: ${missingPointers.join(", ")}`,
    evidence: missingPointers[0],
    howToFix:
      "Add `.goat-flow/security-policy.md` to `.goat-flow/code-map.md` and to the Router Table in each present agent instruction file. Keep the policy optional; do not create it solely to satisfy this check.",
  };
}

const otherFiles: BuildCheck = {
  id: "other-files",
  name: "Other required files",
  scope: "setup",
  provenance: setupSpecProvenance([
    "workflow/manifest.json",
    "workflow/setup/reference/execution-loop.md",
  ]),
  /** Run the Other required files check. */
  run: (ctx) => {
    const allRequired = [
      ...ctx.structure.required_files,
      ...ctx.structure.required_dirs,
    ];
    const uncovered = allRequired.filter(
      (p) => !NAMED_PATHS.has(p) && !EXCLUDED_MANIFEST_PATHS.has(p),
    );
    const missing = uncovered.filter((p) => {
      const trimmed = p.endsWith("/") ? p.slice(0, -1) : p;
      // Claim writers create this gitignored directory on demand; audit must not require it first.
      if (p === ".goat-flow/state/locks/") {
        if (ctx.fs.isReadableDirectory(trimmed)) return false;
        if (!ctx.fs.isReadableDirectory(".goat-flow")) return true;
        if (!ctx.fs.listDir(".goat-flow").includes("state")) return false;
        return (
          !ctx.fs.isReadableDirectory(".goat-flow/state") ||
          ctx.fs.listDir(".goat-flow/state").includes("locks")
        );
      }
      return !ctx.fs.exists(trimmed);
    });
    if (missing.length > 0) {
      return {
        check: "Other required files",
        message: `Missing: ${missing.join(", ")}`,
        evidence: missing[0],
        howToFix: `Create ${missing.join(", ")} by running \`${PINNED_GOAT_FLOW_INVOCATION} setup\` or creating them manually.`,
      };
    }
    return installedSecurityPolicyDiscoveryFailure(ctx);
  },
};

const configExistsAndParses: BuildCheck = {
  id: "config-parses",
  name: "Config file",
  scope: "setup",
  provenance: setupSpecProvenance([
    "workflow/manifest.json",
    ".goat-flow/config.yaml",
  ]),
  /** Run the Config file check. */
  run: (ctx) => {
    if (!ctx.config.exists) {
      return {
        check: "Config file",
        message: ".goat-flow/config.yaml does not exist",
        howToFix: `Create .goat-flow/config.yaml by running \`${PINNED_GOAT_FLOW_INVOCATION} setup\`.`,
      };
    }
    if (ctx.config.parseError) {
      return {
        check: "Config file",
        message: `Parse error: ${ctx.config.parseError}`,
        evidence: ".goat-flow/config.yaml",
        howToFix: "Fix the YAML syntax error in .goat-flow/config.yaml.",
      };
    }
    if (!ctx.config.valid) {
      const [firstError] = ctx.config.errors;
      const detail = firstError
        ? `${firstError.path}: ${firstError.message}`
        : "validation failed";
      return {
        check: "Config file",
        message: `Validation error: ${detail}`,
        evidence: ".goat-flow/config.yaml",
        howToFix:
          "Fix the validation error in .goat-flow/config.yaml so it matches the manifest-backed config contract.",
      };
    }
    return null;
  },
};

const configVersionCurrent: BuildCheck = {
  id: "config-version",
  name: "Config version",
  scope: "setup",
  provenance: setupSpecProvenance([
    ".goat-flow/config.yaml",
    "src/cli/constants.ts",
  ]),
  skip: (ctx) => !ctx.config.exists || ctx.config.parseError !== null,
  /** Run the Config version check. */
  run: (ctx) => {
    const version = ctx.config.config.version;
    if (!version) {
      return {
        check: "Config version",
        message: "version field missing from config.yaml",
        howToFix: `Add \`version: "${AUDIT_VERSION}"\` to .goat-flow/config.yaml.`,
      };
    }
    if (version !== AUDIT_VERSION) {
      // An older CLI must not prescribe rewriting a newer install backwards.
      if (projectIsAheadOfCli(version, AUDIT_VERSION)) {
        return {
          check: "Config version",
          message: `Config version ${version} is newer than this CLI (${AUDIT_VERSION})`,
          howToFix: `This CLI is the stale side. Use the source checkout that installed goat-flow ${version}, or run \`npx @blundergoat/goat-flow@${version}\` after that release is published. Do not downgrade the version field in .goat-flow/config.yaml.`,
        };
      }
      const prerequisite = needsIntermediateUpgrade(version)
        ? `First run \`npx @blundergoat/goat-flow@${INTERMEDIATE_UPGRADE_VERSION} install . --agent <id>\`. Then run`
        : "Run";
      return {
        check: "Config version",
        message: `Config version ${version} does not match current ${AUDIT_VERSION}`,
        howToFix: `${prerequisite} \`${PINNED_GOAT_FLOW_INVOCATION} install . --agent <id> --update-config-version\`.`,
      };
    }
    return null;
  },
};

/**
 * A shared script stays active as long as any one of its owners is on.
 * The drift check also accounts for launcher files that read the saved choices.
 *
 * @param choices - hook switches saved in the audited project
 * @returns registry filenames used only by disabled hooks
 */
export function disabledOnlyHookScripts(
  choices: GoatFlowConfig["hooks"],
): Set<string> {
  const specs = listHookSpecs();
  const dormant = new Set(specs.flatMap((spec) => spec.scriptFiles));
  for (const spec of specs) {
    const choice =
      choices[spec.id] ??
      (spec.id === "gruff-code-quality"
        ? choices["gruff-on-change"]
        : undefined);
    if (!(choice?.enabled ?? spec.defaultEnabled)) continue;
    for (const file of spec.scriptFiles) dormant.delete(file);
  }

  return dormant;
}

/** An old guard switch can leave a script dormant even when the config has no entry under its current name. */
function versionCheckChoices(ctx: AuditContext): GoatFlowConfig["hooks"] {
  const choices = ctx.config.config.hooks;
  if (choices["deny-dangerous"]) return choices;
  try {
    const saved = parsePolicyChoices(
      ctx.fs.readFile(".goat-flow/config.yaml") ?? "",
    );
    if (saved["deny-dangerous"] === false)
      return { ...choices, "deny-dangerous": { enabled: false } };
  } catch {
    // Conflicting or malformed switches cannot establish that the script is dormant.
  }
  return choices;
}

const hookVersionCurrent: BuildCheck = {
  id: "hook-version",
  name: "Hook version",
  scope: "setup",
  provenance: setupSpecProvenance([
    ".goat-flow/hooks/deny-dangerous.mjs",
    "workflow/hooks/deny-git-mutations.mjs",
    "workflow/hooks/policy-evaluation.mjs",
    ".goat-flow/hooks/gruff-code-quality.mjs",
    ".goat-flow/hooks/post-turn-safety.mjs",
    "src/cli/constants.ts",
  ]),
  /** Run the Hook version check. */
  run: (ctx) => {
    // Central hook dispatchers carry a `goat-flow-hook-version: X.Y.Z` stamp.
    // Older installs can lack Gruff until a user saves a choice for it.
    const choices = versionCheckChoices(ctx);
    const dormant = disabledOnlyHookScripts(choices);
    const hookFiles = [
      { file: "deny-dangerous.mjs", required: true },
      { file: "deny-git-mutations.mjs", required: true },
      { file: "policy-evaluation.mjs", required: true },
      {
        file: "gruff-code-quality.mjs",
        required: Boolean(
          choices["gruff-code-quality"] ?? choices["gruff-on-change"],
        ),
      },
      { file: "post-turn-safety.mjs", required: true },
    ];
    for (const { file: hookFile, required } of hookFiles) {
      const relPath = `.goat-flow/hooks/${hookFile}`;
      const content = ctx.fs.readFile(relPath);
      if (content === null) {
        if (!required) continue;
        return {
          check: "Hook version",
          message: `${relPath} is missing from the installed hook dispatcher set`,
          evidence: relPath,
          howToFix: `Re-run \`${PINNED_GOAT_FLOW_INVOCATION} hooks sync\` to install the required hook files.`,
        };
      }
      // Sync fills a missing file even when it preserves an older copy already on disk.
      if (dormant.has(hookFile)) continue;
      const stamped = content.match(
        /goat-flow-hook-version:\s*([0-9]+\.[0-9]+\.[0-9]+)/,
      );
      if (!stamped) {
        return {
          check: "Hook version",
          message: `${relPath} has no goat-flow-hook-version stamp (installed before ${AUDIT_VERSION})`,
          evidence: relPath,
          howToFix: `Re-run \`${PINNED_GOAT_FLOW_INVOCATION} hooks sync\` to update the hook files.`,
        };
      }
      const stampedVersion = stamped[1];
      if (stampedVersion !== AUDIT_VERSION) {
        // `hooks sync` rewrites installed hook files from the running CLI's
        // bundle, so telling an older CLI to sync would overwrite newer
        // guardrails with its own older copies.
        if (
          stampedVersion !== undefined &&
          projectIsAheadOfCli(stampedVersion, AUDIT_VERSION)
        ) {
          return {
            check: "Hook version",
            message: `${relPath} is goat-flow-hook-version ${stampedVersion}, newer than this CLI (${AUDIT_VERSION})`,
            evidence: relPath,
            howToFix: `This CLI is the stale side. Use the source checkout that installed goat-flow ${stampedVersion}, or run \`npx @blundergoat/goat-flow@${stampedVersion}\` after that release is published. Do not run \`hooks sync\` from ${AUDIT_VERSION}, which would overwrite the newer hook files.`,
          };
        }
        return {
          check: "Hook version",
          message: `${relPath} is goat-flow-hook-version ${stampedVersion} but the current release is ${AUDIT_VERSION}`,
          evidence: relPath,
          howToFix: `Re-run \`${PINNED_GOAT_FLOW_INVOCATION} hooks sync\` to update the hook files.`,
        };
      }
    }
    return null;
  },
};

/** 16 setup-scope build checks */
export const SETUP_CHECKS: BuildCheck[] = [
  lessons,
  footguns,
  architecture,
  codeMap,
  glossary,
  patterns,
  decisions,
  sessionLogs,
  plans,
  scratchpad,
  goatFlowGitignoreContent,
  instructionFileSkillReferencePointer,
  otherFiles,
  configExistsAndParses,
  configVersionCurrent,
  hookVersionCurrent,
];
