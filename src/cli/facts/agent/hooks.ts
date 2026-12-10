/**
 * Extracts the hook facts shown by audit and dashboard status screens.
 * Use these readers when a user needs to know whether local hook files, registrations, and executable policy rules provide the claimed coverage.
 */
import type { AgentProfile, AgentFacts, ReadonlyFS } from "../../types.js";
import { getHookSpec } from "../../server/hooks-registry.js";
import {
  buildDenyRegistration,
  buildHookRegistration,
  readHookConfig,
} from "./hook-registration.js";

/** Regex matching common lint, typecheck, test, and format-check tool invocations. */
const POST_TURN_VALIDATION_COMMAND_PATTERN =
  /\b(shellcheck|eslint|tsc|phpstan|ruff|mypy|flake8|rubocop|stylelint|ktlint|swiftlint)\b|biome\s+check|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:lint|typecheck|test(?::[A-Za-z0-9:_-]+)?|format(?::check)?)\b|cargo\s+check|go\s+vet|prettier\s+--check|bash\s+-n\b|(?:^|\s)(?:bash\s+)?(?:\.\/)?scripts\/preflight-checks\.sh\b/i;
const LEGACY_GUARDRAIL_HOOK_FILES = [
  "guard-common.sh",
  "guard-destructive-shell.sh",
  "guard-secret-paths.sh",
  "guard-repository-writes.sh",
];
const SHARED_POLICY_FILES = [
  ".goat-flow/hooks/deny-dangerous/guard-runtime.sh",
  ".goat-flow/hooks/deny-dangerous/patterns-shell.sh",
  ".goat-flow/hooks/deny-dangerous/patterns-paths.sh",
  ".goat-flow/hooks/deny-dangerous/patterns-writes.sh",
  ".goat-flow/hooks/deny-dangerous/deny-dangerous-self-test.sh",
];

/** Detect shell lines that intentionally mask validation failures with `|| true`. */
function lineSwallowsValidationFailure(line: string): boolean {
  if (line.includes("|| true") === false) return false;
  if (line.trimStart().startsWith("#")) return false;
  if (/\bcommand\s+-v\b/.test(line)) return false;
  return POST_TURN_VALIDATION_COMMAND_PATTERN.test(line);
}

/** Detect whether a post-turn hook runs real lint, typecheck, or format-check commands. */
function hasPostTurnValidationCommands(hookContent: string): boolean {
  return hookContent
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && line.startsWith("#") === false)
    .some((line) => POST_TURN_VALIDATION_COMMAND_PATTERN.test(line));
}

/** Analyze a hook script for post-turn validation characteristics. */
function analyzePostTurnScript(hookContent: string): {
  exitsZero: boolean;
  hasValidation: boolean;
  swallowsFailures: boolean;
} {
  /** Non-empty, non-comment lines from the hook script */
  const lines = hookContent
    .trim()
    .split("\n")
    .filter((l) => l.trim() && l.trim().startsWith("#") === false);
  /** Last meaningful line of the hook script */
  const lastLine = lines[lines.length - 1];
  return {
    exitsZero: lastLine !== undefined && lastLine.trim() === "exit 0",
    hasValidation: hasPostTurnValidationCommands(hookContent),
    swallowsFailures: lines.some(lineSwallowsValidationFailure),
  };
}

/** Check each generated decision and the call that dispatches it in its owning module. */
function managedDenyRuleUses(
  hookPath: string,
  modules: ReadonlyMap<string, string>,
) {
  if (!/\/deny-(?:dangerous|git-mutations)\.mjs$/u.test(hookPath))
    return undefined;
  /** Read executable statements from the generated module, excluding its block comments. */
  const source = (name: string) =>
    (modules.get(name) ?? "").replace(/\/\*[\s\S]*?\*\//gu, "");
  const shell = source("deny-dangerous/patterns-shell.mjs");
  const git = source("deny-dangerous/git-command.mjs");
  const evaluation = source("policy-evaluation.mjs");
  const shellDispatched =
    /^\s*return\s*\(+\s*await\s+checkDestructiveSegment\s*\(\s*context\s*,/mu.test(
      evaluation,
    );
  return {
    blocksRmRf:
      shellDispatched &&
      /^\s*if\s*\(\s*!\s*rmHasRecursive\s*\(\s*context\.normalized\s*\)\s*\)/mu.test(
        shell,
      ) &&
      /^\s*const\s+cleanup\s*=\s*recursiveRemovalReason\s*\(\s*context\s*\)\s*\?\?/mu.test(
        shell,
      ),
    blocksGitPush:
      /^\s*const\s+reason\s*=\s*\(\s*await\s+checkGitSegment\s*\(\s*context\.trimmed\s*,/mu.test(
        evaluation,
      ) &&
      /^\s*if\s*\(\s*isGitPush\s*\(\s*context\s*\)\s*\)/mu.test(git) &&
      /^\s*const\s+reason\s*=\s*gitWriteBlockReason\s*\(\s*inspection\.context\s*\)/mu.test(
        git,
      ),
    blocksChmod:
      shellDispatched &&
      /^\s*\(c\)\s*=>\s*ruleReason\s*\(\s*chmodCommand\.test\(c\.normalized\)\s*&&\s*chmodWorldWritable\.test\(c\.normalized\)\s*,/mu.test(
        shell,
      ) &&
      /^\s*return\s+deny\s*\(\s*firstSegmentRuleReason\s*\(\s*destructiveRules\s*,\s*context\s*\)/mu.test(
        shell,
      ),
    blocksPipeToShell:
      shellDispatched &&
      /^\s*const\s+consumer\s*=\s*checkPipelineShellConsumers\s*\(\s*context\.trimmed\s*,/mu.test(
        shell,
      ) &&
      /^\s*if\s*\(\s*consumer\s*!==\s*null\s*\)\s*return\s+deny\s*\(\s*consumer\s*\)/mu.test(
        shell,
      ),
  };
}

/** Check deny hook script content for quality indicators. */
function analyzeDenyScript(
  denyContent: string,
  managedRules?: ReturnType<typeof managedDenyRuleUses>,
): {
  hasBlocks: boolean;
  usesJq: boolean;
  handlesChaining: boolean;
  blocksRmRf: boolean;
  blocksGitPush: boolean;
  blocksChmod: boolean;
  blocksPipeToShell: boolean;
  blocksCloudDestructive: boolean;
} {
  return {
    hasBlocks:
      /exit\s+2|block|BLOCK/i.test(denyContent) &&
      denyContent.split("\n").length > 5,
    usesJq:
      /\bjq\b/.test(denyContent) &&
      !/grep\s+-[a-zA-Z]*P/.test(
        denyContent
          .split("\n")
          .filter((l) => !l.trimStart().startsWith("#"))
          .join("\n"),
      ),
    handlesChaining:
      /&&|\|\||;/.test(denyContent) && /split|segment|chain/i.test(denyContent),
    // Hooks other than the managed Node deny modules have no verified rule uses, so keyword matching over the hook text decides these rules.
    ...(managedRules ?? {
      blocksRmRf: /rm\s*.*-.*r.*f|rm\s*-rf/i.test(denyContent),
      blocksGitPush: /git\s+push/i.test(denyContent),
      blocksChmod: /chmod.*777/.test(denyContent),
      blocksPipeToShell:
        /(curl|wget)[^|]*\|\s*(ba)?sh/i.test(denyContent) ||
        /pipe-to-shell/i.test(denyContent) ||
        (denyContent.includes("function checkPipelineShellConsumers(") &&
          denyContent.includes("function isDownloaderPipeSource(")),
    }),
    blocksCloudDestructive:
      /docker\s+push|terraform\s+(destroy|apply.*-auto-approve)|aws\s+(s3\s+rm|ec2\s+terminate)/i.test(
        denyContent.replaceAll("[ \\t\\n\\v\\f\\r]+", " "),
      ),
  };
}

/** Apply settings-based Bash deny pattern overrides to hook facts. */
function applySettingsDenyOverrides(
  denyStr: string,
  hook: {
    denyExists: boolean;
    denyHasBlocks: boolean;
    denyIsConfigBased: boolean;
    denyUsesJq: boolean;
    denyHandlesChaining: boolean;
    denyBlocksRmRf: boolean;
    denyBlocksGitPush: boolean;
    denyBlocksChmod: boolean;
    denyBlocksPipeToShell: boolean;
    denyBlocksCloudDestructive: boolean;
  },
): void {
  // Settings deny counts as a deny mechanism existing
  if (hook.denyExists === false && denyStr.includes("Bash(")) {
    hook.denyExists = true;
    // settings.json deny is mechanical blocking
    hook.denyHasBlocks = true;
    // Config-based deny - jq/chaining checks are not applicable
    hook.denyIsConfigBased = true;
  }
  // Mirror the shell-hook safety checks against settings-based Bash deny rules.
  if (/Bash\(.*rm -rf|Bash\(.*rm -fr/i.test(denyStr))
    hook.denyBlocksRmRf = true;
  // Settings Git denials remain separate defence in depth; they cannot stand in for the managed Git policy.
  if (/Bash\(.*chmod 777/i.test(denyStr)) hook.denyBlocksChmod = true;
  if (
    /Bash\(.*(curl|wget).*(\|\s*(ba)?sh|\|\s*sh)/i.test(denyStr) ||
    /Bash\(.*pipe-to-shell/i.test(denyStr)
  ) {
    hook.denyBlocksPipeToShell = true;
  }
  if (
    /Bash\(.*(docker push|terraform destroy|terraform apply|aws s3 rm|aws ec2 terminate)/i.test(
      denyStr,
    )
  )
    hook.denyBlocksCloudDestructive = true;
}

/** Enrich deny hook facts from settings.json Bash deny patterns. */
function enrichDenyFromSettings(
  settingsParsed: unknown,
  hasDenyPatterns: boolean,
  hook: {
    denyExists: boolean;
    denyHasBlocks: boolean;
    denyIsConfigBased: boolean;
    denyUsesJq: boolean;
    denyHandlesChaining: boolean;
    denyBlocksRmRf: boolean;
    denyBlocksGitPush: boolean;
    denyBlocksChmod: boolean;
    denyBlocksPipeToShell: boolean;
    denyBlocksCloudDestructive: boolean;
  },
): void {
  if (!hasDenyPatterns || !settingsParsed) return;
  /** Permissions object from the parsed settings */
  const perms = (settingsParsed as Record<string, unknown>).permissions as
    Record<string, unknown> | undefined;
  /** Raw deny array from permissions */
  const rawDeny = perms?.deny;
  if (!Array.isArray(rawDeny)) return;
  /** All deny patterns concatenated for pattern matching */
  const denyStr = (rawDeny as string[]).join(" ");
  applySettingsDenyOverrides(denyStr, hook);
}

/** Subset of hook facts describing deny-hook blocking behavior. */
type HookDenyFacts = Pick<
  AgentFacts["hooks"],
  | "denyExists"
  | "denyHasBlocks"
  | "denyIsConfigBased"
  | "denyUsesJq"
  | "denyHandlesChaining"
  | "denyBlocksRmRf"
  | "denyBlocksGitPush"
  | "denyBlocksChmod"
  | "denyBlocksPipeToShell"
  | "denyBlocksCloudDestructive"
>;

/** Subset of hook facts describing post-turn hook registration and behavior. */
type PostTurnFacts = Pick<
  AgentFacts["hooks"],
  | "postTurnExists"
  | "postTurnRegistered"
  | "postTurnRegisteredPath"
  | "postTurnExecutable"
  | "postTurnExitsZero"
  | "postTurnHasValidation"
  | "postTurnSwallowsFailures"
>;

/** Subset of hook facts describing post-turn registration state. */
type HookRegistrationFacts = Pick<
  AgentFacts["hooks"],
  "postTurnRegistered" | "postTurnRegisteredPath"
>;

/** Resolve the deny hook script path for the current agent, if it has one. */
function resolveDenyHookPath(
  fs: ReadonlyFS,
  agent: AgentProfile,
): string | null {
  const primary = agent.hooksDir
    ? [
        `${agent.hooksDir}/deny-dangerous.mjs`,
        `${agent.hooksDir}/deny-dangerous.sh`,
      ]
    : [];
  const candidates = [
    ...primary,
    agent.denyHookFile,
    agent.hooksDir ? `${agent.hooksDir}/guard-repository-writes.sh` : null,
  ];
  for (const path of candidates) {
    if (path && fs.exists(path)) return path;
  }

  return resolveDenyMechanismPath(agent);
}

/** Resolve the primary deny mechanism path for agents that may use settings, scripts, or both. */
function resolveDenyMechanismPath(agent: AgentProfile): string | null {
  if (agent.denyMechanism?.type === "deny-script") {
    return agent.denyMechanism.path;
  }
  if (agent.denyMechanism?.type === "both") {
    return agent.denyMechanism.scriptPath;
  }
  return null;
}

/**
 * List the policy files that must sit beside a deny hook for its protection to be real, so the audit reports partial guardrails as absent.
 *
 * @param fs - read-only view of the target project
 * @param denyHookPath - project-relative deny hook path; null means no hook is configured and there is nothing to support
 * @returns every required sibling, or an empty list when any one is missing, because a partial set gives the user no working policy
 */
function siblingGuardrailPaths(
  fs: ReadonlyFS,
  denyHookPath: string | null,
): string[] {
  // Nothing registered, so there are no supporting files to report either way.
  if (!denyHookPath) return [];
  if (/\/deny-(?:dangerous|git-mutations)\.mjs$/u.test(denyHookPath)) {
    const hookId = denyHookPath.slice(denyHookPath.lastIndexOf("/") + 1, -4);
    const paths =
      getHookSpec(hookId)?.scriptFiles.map(
        (file) =>
          `${denyHookPath.slice(0, denyHookPath.lastIndexOf("/"))}/${file}`,
      ) ?? [];
    return paths.every((path) => fs.exists(path)) ? paths : [];
  }
  // The current deny hook keeps its policy files at fixed paths shared by every agent.
  if (/\/deny-(?:dangerous|git-mutations)\.sh$/u.test(denyHookPath)) {
    return SHARED_POLICY_FILES.every((path) => fs.exists(path))
      ? SHARED_POLICY_FILES
      : [];
  }
  const slash = denyHookPath.lastIndexOf("/");
  // A bare filename gives no directory to search, so no sibling set can be confirmed.
  if (slash === -1) return [];
  const dir = denyHookPath.slice(0, slash);
  const paths = LEGACY_GUARDRAIL_HOOK_FILES.map((file) => `${dir}/${file}`);
  return paths.every((path) => fs.exists(path)) ? paths : [];
}

/** Build the empty deny-hook fact object used when no deny hook is available. */
function createEmptyDenyFacts(hasDenyHook: boolean): HookDenyFacts {
  return {
    denyExists: hasDenyHook,
    denyHasBlocks: false,
    denyIsConfigBased: false,
    denyUsesJq: false,
    denyHandlesChaining: false,
    denyBlocksRmRf: false,
    denyBlocksGitPush: false,
    denyBlocksChmod: false,
    denyBlocksPipeToShell: false,
    denyBlocksCloudDestructive: false,
  };
}

/** Analyze the deny hook script on disk for the blocking behaviors we care about. */
function analyzeDenyHookPath(
  fs: ReadonlyFS,
  denyHookPath: string | null,
): HookDenyFacts {
  const denyExists = denyHookPath !== null && fs.exists(denyHookPath);
  const hook = createEmptyDenyFacts(denyExists);
  if (!denyExists || !denyHookPath) {
    return hook;
  }

  const denyContent = fs.readFile(denyHookPath);
  if (!denyContent) {
    return hook;
  }

  const requiredPaths = siblingGuardrailPaths(fs, denyHookPath);
  if (
    /\/deny-(?:dangerous|git-mutations)\.(?:mjs|sh)$/u.test(denyHookPath) &&
    requiredPaths.length === 0
  ) {
    return createEmptyDenyFacts(false);
  }
  const directory = denyHookPath.slice(0, denyHookPath.lastIndexOf("/") + 1);
  const guardrailContents = new Map(
    requiredPaths
      // Corpus examples and vendored text cannot establish active policy coverage.
      .filter(
        (path) =>
          !path.includes("/vendor/") &&
          !path.endsWith("/corpus.json") &&
          !path.endsWith("/policy-corpus.mjs"),
      )
      .map(
        (path) =>
          [path.slice(directory.length), fs.readFile(path) ?? ""] as const,
      ),
  );
  const analysis = analyzeDenyScript(
    [...guardrailContents.values()].join("\n") || denyContent,
    managedDenyRuleUses(denyHookPath, guardrailContents),
  );
  return {
    ...hook,
    denyHasBlocks: analysis.hasBlocks,
    denyUsesJq: !denyHookPath.endsWith(".mjs") && analysis.usesJq,
    denyHandlesChaining: analysis.handlesChaining,
    denyBlocksRmRf: analysis.blocksRmRf,
    denyBlocksGitPush:
      /\/deny-git-mutations\.(?:mjs|sh)$/u.test(denyHookPath) &&
      analysis.blocksGitPush,
    denyBlocksChmod: analysis.blocksChmod,
    denyBlocksPipeToShell: analysis.blocksPipeToShell,
    denyBlocksCloudDestructive: analysis.blocksCloudDestructive,
  };
}

/** Detect the executable secret-blocking rule, not just probe labels. */
function denyHookHasActiveSecretRule(content: string): boolean {
  const hasSecretFunction = /\bis_secret_path_touch\s*\(\)/.test(content);
  const hasSecretFlag = /\btouches_secret\b/.test(content);
  const hasSecretBlock = /block\s+["']Secret-file access/.test(content);
  const hasNativeRule =
    /export async function checkSecretSegment\b/u.test(content) &&
    content.includes('scope: "secret"');
  return (
    [hasSecretFunction, hasSecretFlag].every(Boolean) ||
    hasSecretBlock ||
    hasNativeRule
  );
}

/** Detect relative/home root normalization for secret path checks. */
function denyHookHasNormalizedSecretRoots(content: string): boolean {
  const hasRootMatcher = content.includes("((\\./|\\.\\./|~/)*)");
  const hasBoundaryAwareDirectoryMatcher =
    content.includes("local secret_directory_re=") &&
    content.includes("(^|[[:space:]]|=|:|/|");
  const hasSelfTestRoots = [
    "cat ./.env",
    "cat ../.env",
    "cat ~/.ssh/id_rsa",
  ].every((marker) => content.includes(marker));
  const hasNativeRootMatcher =
    content.includes("function isSecretPathTouch(") &&
    content.includes("stripPolicyShellQuotesForPathScan(");
  return (
    hasRootMatcher ||
    hasBoundaryAwareDirectoryMatcher ||
    hasSelfTestRoots ||
    hasNativeRootMatcher
  );
}

/**
 * Detect the required Bash secret-path families: env files, SSH and AWS stores, registry and plaintext credentials, and key extensions.
 * A bare `secrets` folder is deliberately not a family, so a project with a secrets route passes this check.
 *
 * @param content - text of the installed secret-path policy file; an older hook without these markers reports no coverage
 * @returns true only when every family marker is present
 */
function denyHookHasSecretFamilyMarkers(content: string): boolean {
  const hasKeyExtensionFamily =
    content.includes("\\.(pem|key|pfx)") ||
    content.includes("\\.(pem|key|pfx|p12)") ||
    content.includes("\\.\\(pem\\|key\\|pfx\\)");
  const hasCredentialStoreFamilies =
    (content.includes("\\.ssh/") && content.includes("\\.aws/")) ||
    content.includes("(\\.ssh|\\.aws|");
  return [
    /\\\.env/.test(content),
    /\\\.env\\\.example/.test(content) || /\.env\.example/.test(content),
    hasCredentialStoreFamilies,
    [
      "\\.netrc",
      "\\.git-credentials",
      "\\.config/gh/hosts\\.yml",
      "\\.pgpass",
    ].every((marker) => content.includes(marker)),
    /credentials/.test(content) || /\\\.npmrc|\\\.pypirc/.test(content),
    hasKeyExtensionFamily,
  ].every(Boolean);
}

/** Detect whether the Bash deny hook blocks direct literal secret-bearing paths
 *  (.env, SSH/AWS paths, credentials, and key material). Required because
 *  file-read deny rules do not apply to Bash. */
function detectBashDenyCoversSecrets(
  fs: ReadonlyFS,
  denyHookPath: string | null,
): boolean {
  if (!denyHookPath || !fs.exists(denyHookPath)) return false;
  const secretSibling = siblingGuardrailPaths(fs, denyHookPath).find(
    (path) =>
      path.endsWith("/patterns-paths.sh") ||
      path.endsWith("/patterns-paths.mjs") ||
      path.endsWith("/guard-secret-paths.sh"),
  );
  const content = fs
    .readFile(secretSibling ?? denyHookPath)
    ?.replaceAll("\\/", "/");
  if (!content) return false;
  return (
    denyHookHasActiveSecretRule(content) &&
    denyHookHasNormalizedSecretRoots(content) &&
    denyHookHasSecretFamilyMarkers(content)
  );
}

/** Detect hardcoded absolute paths inside shell hook lines. */
function lineHasAbsolutePath(line: string): boolean {
  return (
    !line.trimStart().startsWith("#") &&
    !/\$\(git rev-parse/.test(line) &&
    /\/(home|Users|tmp|var|opt)\/\w+\//.test(line)
  );
}

/** List hook scripts that contain hardcoded absolute paths. */
function findAbsolutePathHooks(
  fs: ReadonlyFS,
  hooksDir: string | null,
): string[] {
  if (!hooksDir || !fs.exists(hooksDir)) return [];
  const absolutePathHooks: string[] = [];

  for (const hookFile of fs.listDir(hooksDir)) {
    if (!/\.(?:mjs|sh)$/u.test(hookFile)) continue;
    const hookContent = fs.readFile(`${hooksDir}/${hookFile}`);
    if (!hookContent) continue;
    if (hookContent.split("\n").some(lineHasAbsolutePath)) {
      absolutePathHooks.push(hookFile);
    }
  }

  return absolutePathHooks;
}

/**
 * Extract all hook-related facts: deny hooks, post-turn, and compaction registration.
 *
 * @param fs - project filesystem adapter used to inspect installed hook files
 * @param agent - agent profile whose hook locations and event model are being read
 * @param settingsParsed - parsed agent settings object, or null/unknown when parsing failed
 * @param hasDenyPatterns - whether settings-level deny patterns cover dangerous operations
 * @param hasValidSettings - whether the agent settings file parsed cleanly
 * @returns hook facts excluding secret-pattern coverage, which settings extraction owns
 */
export function extractHookFacts(
  fs: ReadonlyFS,
  agent: AgentProfile,
  settingsParsed: unknown,
  hasDenyPatterns: boolean,
  hasValidSettings: boolean,
): Omit<AgentFacts["hooks"], "readDenyCoversSecrets"> {
  const hookConfig = readHookConfig(
    fs,
    agent,
    settingsParsed,
    hasValidSettings,
  );
  const registration = buildHookRegistration(agent, hookConfig.parsed);
  const denyHookPath = resolveDenyHookPath(fs, agent);
  const hook = analyzeDenyHookPath(fs, denyHookPath);
  const absolutePathHooks = findAbsolutePathHooks(fs, agent.hooksDir);
  const denyRegistration = buildDenyRegistration(agent, hookConfig.parsed);
  const gitRegistration = buildDenyRegistration(
    agent,
    hookConfig.parsed,
    "deny-git-mutations",
  );
  const nativeGitPath = agent.hooksDir
    ? `${agent.hooksDir}/deny-git-mutations.mjs`
    : null;
  const gitPath =
    nativeGitPath && fs.exists(nativeGitPath)
      ? nativeGitPath
      : agent.hooksDir
        ? `${agent.hooksDir}/deny-git-mutations.sh`
        : null;
  const gitHook = analyzeDenyHookPath(fs, gitPath);
  const bashDenyCoversSecrets = detectBashDenyCoversSecrets(fs, denyHookPath);

  // Second: also check settings.json Bash deny patterns
  enrichDenyFromSettings(settingsParsed, hasDenyPatterns, hook);

  const postTurn = extractPostTurnFacts(fs, agent, registration);

  return {
    ...hook,
    ...denyRegistration,
    gitDenyExists: gitHook.denyExists,
    gitDenyIsRegistered: gitRegistration.denyIsRegistered,
    gitDenyRegisteredPath: gitRegistration.denyRegisteredPath,
    denyBlocksGitPush: gitHook.denyBlocksGitPush,
    ...postTurn,
    absolutePathHooks,
    bashDenyCoversSecrets,
  };
}

/** Analyze a hook script file for exit-zero and validation behavior. */
function analyzeHookScriptAtPath(
  fs: ReadonlyFS,
  scriptPath: string,
): Pick<
  PostTurnFacts,
  "postTurnExitsZero" | "postTurnHasValidation" | "postTurnSwallowsFailures"
> {
  const hookContent = fs.readFile(scriptPath);
  if (!hookContent) {
    return {
      postTurnExitsZero: false,
      postTurnHasValidation: false,
      postTurnSwallowsFailures: false,
    };
  }

  const analysis = analyzePostTurnScript(hookContent);
  return {
    postTurnExitsZero: analysis.exitsZero,
    postTurnHasValidation: analysis.hasValidation,
    postTurnSwallowsFailures: analysis.swallowsFailures,
  };
}

/** Extract post-turn facts from Codex hook registration. */
function extractCodexPostTurnFacts(
  fs: ReadonlyFS,
  registration: HookRegistrationFacts,
): PostTurnFacts {
  const postTurnRegisteredPath = registration.postTurnRegisteredPath;
  const postTurnExists =
    registration.postTurnRegistered &&
    postTurnRegisteredPath !== null &&
    fs.exists(postTurnRegisteredPath);
  const postTurnExecutable = postTurnExists
    ? postTurnRegisteredPath.endsWith(".mjs") ||
      fs.isExecutable(postTurnRegisteredPath)
    : false;

  return {
    postTurnRegistered: registration.postTurnRegistered,
    postTurnRegisteredPath,
    postTurnExists,
    postTurnExecutable,
    ...(postTurnExists && postTurnRegisteredPath
      ? analyzeHookScriptAtPath(fs, postTurnRegisteredPath)
      : {
          postTurnExitsZero: false,
          postTurnHasValidation: false,
          postTurnSwallowsFailures: false,
        }),
  };
}

/** Extract post-turn facts from shell hook directories. */
function extractDirectoryPostTurnFacts(
  fs: ReadonlyFS,
  registration: HookRegistrationFacts,
): PostTurnFacts {
  const postTurnRegisteredPath = registration.postTurnRegisteredPath;
  const postTurnExists =
    registration.postTurnRegistered &&
    postTurnRegisteredPath !== null &&
    fs.exists(postTurnRegisteredPath);
  const postTurnExecutable = postTurnExists
    ? postTurnRegisteredPath.endsWith(".mjs") ||
      fs.isExecutable(postTurnRegisteredPath)
    : false;

  return {
    postTurnRegistered: registration.postTurnRegistered,
    postTurnRegisteredPath,
    postTurnExists,
    postTurnExecutable,
    ...(postTurnExists && postTurnRegisteredPath
      ? analyzeHookScriptAtPath(fs, postTurnRegisteredPath)
      : {
          postTurnExitsZero: false,
          postTurnHasValidation: false,
          postTurnSwallowsFailures: false,
        }),
  };
}

/** Extract post-turn and post-tool hook facts. */
function extractPostTurnFacts(
  fs: ReadonlyFS,
  agent: AgentProfile,
  registration: HookRegistrationFacts,
): PostTurnFacts {
  if (agent.id === "codex") {
    return extractCodexPostTurnFacts(fs, registration);
  }

  if (agent.hooksDir) {
    return extractDirectoryPostTurnFacts(fs, registration);
  }

  return {
    postTurnRegistered: false,
    postTurnRegisteredPath: null,
    postTurnExists: false,
    postTurnExecutable: false,
    postTurnExitsZero: false,
    postTurnHasValidation: false,
    postTurnSwallowsFailures: false,
  };
}
