/**
 * Provides disposable projects, mock analyzers, hook launchers, and log readers for Gruff integration tests.
 *
 * Use these fixtures to reproduce a user's PostToolUse flow without changing their real checkout.
 * Each consuming suite registers `after(cleanupHookTestDirs)` so temporary user projects are removed.
 */
import {
  chmodSync,
  closeSync,
  openSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, extname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import {
  copyHookTree,
  hookInvocation,
  hookTreeRoot,
  selectedHookPath,
} from "../helpers/hook-entrypoint.js";
import { pathToFileURL } from "node:url";

const PROJECT_ROOT = resolve(import.meta.dirname, "..", "..");

/** Absolute path of the canonical PostToolUse hook under test. */
const HOOK = join(hookTreeRoot(), "gruff-code-quality.sh");

const disposables: string[] = [];
const analyzerPrograms = new Map<string, string>();
let payloadCounter = 0;

/**
 * Remove every disposable test root created via `makeRoot`.
 *
 * @returns nothing - deletes the registered temp directories from the filesystem
 */
export function cleanupHookTestDirs(): void {
  // Every registered fixture belongs to this test process and must disappear before the user sees a clean workspace.
  for (const disposablePath of disposables) {
    rmSync(disposablePath, { recursive: true, force: true });
  }
}

/**
 * Resolve a tool's absolute path from PATH.
 * Use when a fixture must launch the same Git, Bash, or jq executable available to the user's shell.
 *
 * @param toolName - non-empty binary name such as `bash`; empty text cannot identify a user-installed tool
 * @returns First matching absolute path; never empty when lookup succeeds.
 * @throws When no matching executable exists on the user's PATH.
 */
export function resolveTool(toolName: string): string {
  // Windows command shims may add PATHEXT suffixes; an explicit extension is already exact.
  const executableSuffixes =
    process.platform === "win32" && extname(toolName).length === 0
      ? [
          "",
          ...(process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
            .split(";")
            .filter((executableSuffix) => executableSuffix.length > 0),
        ]
      : [""];
  // Search in host order so the fixture selects the same tool a user would launch.
  for (const pathEntry of (process.env.PATH ?? "").split(delimiter)) {
    const pathDirectory = pathEntry.replace(/^"(.*)"$/u, "$1");
    // Empty PATH entries cannot identify a stable executable location for the fixture.
    if (!pathDirectory) continue;
    // Try each host-supported suffix before moving to the user's next PATH directory.
    for (const executableSuffix of executableSuffixes) {
      const executableCandidatePath = join(
        pathDirectory,
        `${toolName}${executableSuffix}`,
      );
      // The first existing candidate preserves the user's normal PATH precedence.
      if (existsSync(executableCandidatePath)) return executableCandidatePath;
    }
  }
  throw new Error(`required tool not found on PATH: ${toolName}`);
}

/**
 * Build the hook PATH while preserving each fixture's analyzer sandbox.
 * On Windows, the `/usr/bin` and `/bin` entries stand for the host's Git and Node folders; other hosts use the fixture PATH as given.
 *
 * @param pathPrefix - requested fixture PATH; empty deliberately prevents tool discovery
 * @returns Host-compatible PATH passed to the user's simulated hook process.
 */
function buildHookSearchPath(pathPrefix: string): string {
  if (process.platform !== "win32") return pathPrefix;
  const paths = pathPrefix.match(/(?:[A-Za-z]:[\\/])?[^:]+/gu) ?? [];
  const nativePaths = paths.flatMap((path) =>
    ["/usr/bin", "/bin"].includes(path)
      ? [dirname(resolveTool("git")), dirname(process.execPath)]
      : [path],
  );
  return [...new Set(nativePaths)].join(delimiter);
}

/**
 * Create a disposable git root for hook smoke-test isolation.
 *
 * @returns absolute path of a fresh temp directory registered for cleanup
 */
export function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "goat-flow-gruff-hook-"));
  disposables.push(root);
  return root;
}

/**
 * Install the default mock gruff binary used by most hook scenarios.
 *
 * @param root - disposable test root to install into
 * @returns absolute path of the created bin directory
 */
export function writeMockGruff(root: string): string {
  return writeMockGruffBinary(root, "bin", "gruff-ts", "changed.rule");
}

// Generated source mentions child argv; it never supplies the parent fixture's write path.
function nodeAnalyzerSource(program: string): string {
  return [
    'import { appendFileSync } from "node:fs";',
    'import { join } from "node:path";',
    "const args = process.argv.slice(2);",
    'const print = (text) => process.stdout.write(text + "\\n");',
    'const log = (file, text) => appendFileSync(join(process.cwd(), file), text + "\\n");',
    program,
  ].join("\n");
}

/**
 * Write a Node analyzer program and an executable Node shim at the declared binary path; payload logic and timeouts live entirely in Node.
 * It writes both files and creates the binary's folder; the program lives outside analyzed projects, so a mock creates no source edits.
 * Native fixtures use Node with the program's absolute path; restricted proof never admits the shim.
 */
export function writeNodeAnalyzer(binary: string, program: string): void {
  mkdirSync(dirname(binary), { recursive: true });
  const directory = mkdtempSync(join(tmpdir(), "goat-node-analyzer-"));
  disposables.push(directory);
  const programPath = join(directory, "analyzer.mjs");
  analyzerPrograms.set(binary, programPath);
  writeFileSync(programPath, nodeAnalyzerSource(program));
  writeFileSync(
    binary,
    `#!/usr/bin/env node\nimport(${JSON.stringify(pathToFileURL(programPath).href)});\n`,
  );
  chmodSync(binary, 0o755);
}

/**
 * Resolve a declared analyzer for native Node fixtures without its POSIX adapter.
 *
 * @param binary - binary path a mock writer declared for this fixture
 * @returns launch for this process's Node with the analyzer program as its only argument
 * @throws {Error} when the analyzer was not declared for this fixture
 */
export function fixtureAnalyzerInvocation(binary: string) {
  const program = analyzerPrograms.get(binary);
  if (!program) throw new Error(`fixture analyzer not declared: ${binary}`);
  return { executable: process.execPath, args: [program] };
}

/**
 * Writes an executable hook-protocol Gruff fixture into the test root.
 *
 * The mock logs each analysed file to gruff-invocations.log, emits a fixed
 * pre-existing finding on line 1 plus a changed-line finding on line 3, and
 * treats `src/new-file.ts` as a new file with a line-2 finding.
 *
 * @param root - disposable test root to install into
 * @param relativeBinDir - bin directory relative to the root (discovery path under test)
 * @param binaryName - gruff binary name to create (selects the analyzer language)
 * @param changedRuleId - ruleId the mock reports for the changed-line finding
 * @returns absolute path of the created bin directory
 */
export function writeMockGruffBinary(
  root: string,
  relativeBinDir: string,
  binaryName: string,
  changedRuleId: string,
): string {
  const binDir = join(root, relativeBinDir);
  writeNodeAnalyzer(
    join(binDir, binaryName),
    `
if (args[0] !== "hook") process.exit(2);
if (args.includes("--capabilities")) {
  print(${JSON.stringify(V1_GRUFF_CAPABILITIES.replace("gruff-ts", binaryName))});
  process.exit(0);
}
const file = args.at(-1);
log("gruff-invocations.log", file);
const findings = file === "src/new-file.ts"
  ? [{ruleId:"new.rule", message:"new file finding", file:file, line:2, severity:"warning"}]
  : [{ruleId:"old.rule", message:"pre-existing finding", file:file, line:1, severity:"advisory"},
     {ruleId:${JSON.stringify(changedRuleId)}, message:"changed line finding", file:file, line:3, severity:"warning"}];
print(JSON.stringify({contractVersion:"gruff.hook.v1",findings,suppressed:{count:0},config:{schemaOk:true}}));
`,
  );
  return binDir;
}

/**
 * Spawn git with a deterministic PATH inside the disposable test repo.
 *
 * @param root - repo directory to run in
 * @param args - git argv; the call asserts exit status 0
 * @returns nothing - mutates the repo and fails the test on a non-zero exit
 */
export function git(root: string, args: string[]): void {
  const result = spawnSync(resolveTool("git"), args, {
    cwd: root,
    encoding: "utf-8",
    env: { ...process.env, PATH: "/usr/bin:/bin" },
  });
  assert.equal(result.status, 0, result.stderr);
}

/**
 * Initialize the disposable repo without leaking command details into tests.
 *
 * @param root - directory to turn into a git repository
 * @returns nothing - writes the .git directory
 */
export function initGit(root: string): void {
  git(root, ["init", "--quiet"]);
}

/**
 * Escape file names before embedding them in assertion regular expressions.
 *
 * @param literalText - literal text to escape
 * @returns the text with regex metacharacters backslash-escaped
 */
export function escapeRegex(literalText: string): string {
  return literalText.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

/**
 * Run the hook with a JSON payload on stdin the way an agent PostToolUse would.
 *
 * @param root - working directory for the hook process
 * @param payload - PostToolUse payload object serialized to stdin
 * @param pathPrefix - PATH value for the spawn (sandboxes binary discovery)
 * @param extraEnv - extra environment entries merged over process.env
 * @returns the completed spawnSync result with captured stdout/stderr
 */
export function runHook(
  root: string,
  payload: unknown,
  pathPrefix: string,
  extraEnv: NodeJS.ProcessEnv = {},
): ReturnType<typeof spawnSync> {
  payloadCounter += 1;
  const payloadPath = `${root}.payload.${process.pid}.${payloadCounter}.json`;
  writeFileSync(payloadPath, JSON.stringify(payload));
  const descriptor = openSync(payloadPath, "r");
  try {
    const invocation = hookInvocation(HOOK);
    return spawnSync(
      invocation.executable === "bash"
        ? resolveTool("bash")
        : invocation.executable,
      invocation.args,
      {
        cwd: root,
        encoding: "utf-8",
        env: {
          ...process.env,
          ...extraEnv,
          PATH: buildHookSearchPath(pathPrefix),
        },
        stdio: [descriptor, "pipe", "pipe"],
      },
    );
  } finally {
    closeSync(descriptor);
    rmSync(payloadPath, { force: true });
  }
}

/**
 * Run Gruff in the migrated result mode consumed by the provider launcher.
 * Use when a fixture must inspect the bounded result before model-facing adaptation.
 *
 * @param root - non-empty disposable project root used as the hook working directory
 * @param payload - PostToolUse payload; null or malformed input must produce an explicit result
 * @param pathPrefix - PATH used to isolate analyzer and Git discovery; empty prevents tool lookup
 * @param extraEnv - optional fixture overrides; an empty object keeps the default Claude contract
 * @param provider - provider identity embedded in the result; empty or unknown values are invalid
 * @returns completed hook process; empty stdout means the migrated hook failed its result contract
 */
export function runMigratedHook(
  root: string,
  payload: unknown,
  pathPrefix: string,
  extraEnv: NodeJS.ProcessEnv = {},
  provider: "claude" | "codex" | "antigravity" | "copilot" = "claude",
): ReturnType<typeof spawnSync> {
  return runHook(root, payload, pathPrefix, {
    ...extraEnv,
    GOAT_FLOW_HOOK_PROVIDER: provider,
    GOAT_FLOW_HOOK_EVENT: "post-tool",
    GOAT_FLOW_HOOK_PROVIDER_MODE: "fixture",
    GOAT_FLOW_HOOK_ADAPTER_VERSION: "1",
  });
}

/**
 * Writes one edited project for a migrated Gruff result scenario.
 * Use when users need the same source edit while analyzer output or failure changes.
 *
 * @param analyzerEnvelope - analyzer JSON; empty text models no analyzer response
 * @param analyzerBehavior - process controls; an empty object models successful analysis
 * @returns disposable project root; never empty after fixture creation
 */
export function makeEditedGruffContractProject(
  analyzerEnvelope: string,
  analyzerBehavior: Parameters<typeof writeContractGruffBinary>[2] = {},
): string {
  const projectRoot = makeRoot();
  writeContractGruffBinary(projectRoot, analyzerEnvelope, analyzerBehavior);
  writeFileSync(join(projectRoot, ".gruff-ts.yaml"), "rules: {}\n");
  mkdirSync(join(projectRoot, "src"), { recursive: true });
  writeFileSync(join(projectRoot, "src", "sample.ts"), "a\nb\nc\nd\n");
  return projectRoot;
}

/**
 * Reads the neutral result a migrated hook sends toward provider feedback.
 * Use after execution; empty or malformed output fails instead of hiding missing UI feedback.
 *
 * @param hookResult - completed hook process; empty stdout means no result reached the adapter
 * @returns decoded result fields; never null for a conforming migrated hook
 */
export function readMigratedGruffResult(
  hookResult: ReturnType<typeof runMigratedHook>,
): Record<string, unknown> {
  assert.equal(hookResult.status, 0, hookResult.stderr);
  return JSON.parse(hookResult.stdout) as Record<string, unknown>;
}

/**
 * Builds the edit payload users produce when changing the shared Gruff fixture.
 * Use when a scenario needs an attributable file and optional stable session identity.
 *
 * @param sessionIdentifier - non-empty session ID; omitted uses the stable fixture session
 * @returns PostToolUse edit payload; file path and changed range are never empty
 */
export function sampleGruffEditPayload(sessionIdentifier = "fixture-session") {
  return {
    session_id: sessionIdentifier,
    tool_name: "Edit",
    tool_input: {
      file_path: "src/sample.ts",
      changed_ranges: [{ startLine: 3, endLine: 3 }],
    },
  };
}

/**
 * Assert extension-based binary routing through the hook using real payloads.
 *
 * @param root - disposable git root containing mock gruff binaries
 * @param cases - file/rule pairs that prove each extension selects its analyzer
 * @returns nothing - fails the calling test when routing or output mismatches
 */
export function assertExtensionRoutesToExpectedGruff(
  root: string,
  cases: ReadonlyArray<{ file: string; expectedRule: string }>,
): void {
  cases.forEach(({ file, expectedRule }) => {
    const result = runHook(
      root,
      {
        tool_name: "Edit",
        tool_input: {
          file_path: file,
          changed_ranges: [{ startLine: 3, endLine: 3 }],
        },
      },
      "/usr/bin:/bin",
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      new RegExp(
        `\\[warning\\] ${escapeRegex(file)}:3 ${escapeRegex(expectedRule)} - changed line finding`,
      ),
    );
  });
}

/**
 * Assert unsupported hook payloads fail soft without surfacing analyzer output.
 *
 * @param root - disposable git root with the mock gruff binary installed
 * @param payloads - payload shapes that should be skipped by hook preflight
 * @returns nothing - fails the calling test on a non-zero exit or any stdout
 */
export function assertFailSoftSkipPayloadsSilent(
  root: string,
  payloads: ReadonlyArray<unknown>,
): void {
  payloads.forEach((payload) => {
    const result = runHook(root, payload, "/usr/bin:/bin");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "");
  });
}

/** Default gruff.hook.v1 envelope emitted by `writeContractGruffBinary` mocks. */
const DEFAULT_CONTRACT_ENVELOPE =
  '{"contractVersion":"gruff.hook.v1","findings":[{"ruleId":"size.file-length","pillar":"size","severity":"warning","scope":"file","file":"src/sample.ts","line":1,"message":"file too long","remediation":"split it"},{"ruleId":"naming.short","pillar":"naming","severity":"advisory","scope":"line","file":"src/sample.ts","line":3,"message":"too short"}],"suppressed":{"count":2},"ignored":{"paths":[]},"config":{"schemaOk":true,"error":null}}';

/** Clean analyzer response used when the user's edit has no findings. */
export const CLEAN_GRUFF_CONTRACT_ENVELOPE =
  '{"contractVersion":"gruff.hook.v1","findings":[],"suppressed":{"count":0},"ignored":{"paths":[]},"config":{"schemaOk":true,"error":null}}';

/** Capability advertisement of a pre-v2 analyzer; contract mocks print it unless a case supplies another. */
const V1_GRUFF_CAPABILITIES =
  '{"contractVersion":"gruff.hook.v1","analyzer":{"name":"gruff-ts","version":"9.9.9"},"supports":{"changedRanges":true,"diff":true,"baseline":true,"scopeField":true,"metadata":true,"stableIdentity":true,"ignoreReport":true,"newOnly":true},"flags":{"changedRanges":"--changed-ranges","diff":"--diff","baseline":"--baseline"},"flagOrder":"any"}';

/** Capability advertisement measured from gruff-ts 0.5.0 on 2026-09-19; every current port advertises this contract. */
export const V2_GRUFF_CAPABILITIES =
  '{"contractVersion":"gruff.hook.v2","analyzer":{"name":"gruff-ts","version":"0.5.0"},"supports":{"baseline":true,"baselineV3":true,"changedRanges":true,"confidenceGate":true,"deepScanBudget":true,"diagnostics":true,"diff":true,"ignoreReport":true,"metadata":true,"newOnly":true,"scopeField":true,"stableIdentity":true},"flags":{"baseline":"--baseline","changedRanges":"--changed-ranges","deepScanBudget":"--deep-scan-budget","diff":"--diff","failOnDiagnostics":"--fail-on-diagnostics","minConfidence":"--min-confidence"},"flagOrder":"any"}';

/**
 * Builds one gruff.hook.v2 result shaped like the envelope gruff-ts 0.5.0 returned for a single file.
 * Contract: every key the v2 schema requires is present; a case changes one field and the rest keep their measured clean values.
 *
 * @param overrides - top-level envelope keys to replace; an empty object gives a clean one-file result
 * @returns JSON text for the mock analyzer to print
 */
export function v2GruffEnvelope(
  overrides: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    contractVersion: "gruff.hook.v2",
    analyzer: { name: "gruff-ts", version: "0.5.0" },
    run: {
      mode: "full",
      scope: "file",
      paths: ["src/sample.ts"],
      analysedFiles: 1,
      baseline: { applied: false, schemaVersion: null, path: null },
    },
    findings: [],
    diagnostics: [],
    suppressed: { count: 0 },
    suppressions: [],
    ignored: { paths: [] },
    config: { schemaOk: true, error: null },
    ...overrides,
  });
}

/**
 * Builds one gruff.hook.v2 finding with the required keys a measured port emits.
 * Contract: the finding always names the edited fixture file and carries every key the v2 schema requires.
 *
 * @param ruleId - rule identifier shown to the user
 * @param scope - `file`, `project` or `symbol`; symbol findings are filtered by their line span
 * @param line - first reported line
 * @param endLine - last reported line; equal to `line` for a one-line span
 * @returns finding object for `v2GruffEnvelope({ findings })`
 */
export function v2GruffFinding(
  ruleId: string,
  scope: "file" | "project" | "symbol",
  line: number,
  endLine: number,
): Record<string, unknown> {
  return {
    ruleId,
    file: "src/sample.ts",
    line,
    endLine,
    severity: "warning",
    confidence: "high",
    pillar: ruleId.split(".")[0],
    message: `${ruleId} finding`,
    remediation: "fix it",
    symbol: scope === "symbol" ? "sample" : null,
    scope,
    symbolOrdinal: null,
    stableIdentity: `${ruleId}:${line}`,
    fingerprint: `${ruleId}-${line}`,
    baselineStatus: null,
    metadata: {},
  };
}

/** A clean v2 run that analysed nothing, as a port reports an ignored or unreadable operand. */
const V2_RUN_WITHOUT_ANALYSIS = {
  mode: "full",
  scope: "file",
  paths: ["src/sample.ts"],
  analysedFiles: 0,
  baseline: { applied: false, schemaVersion: null, path: null },
};

/** One measured-shape v2 exchange and the neutral result the edit must produce. */
export interface V2OutcomeCase {
  name: string;
  envelope: string;
  behavior?: {
    exitStatus?: number;
    standardError?: string;
    delaySeconds?: number;
  };
  environment?: NodeJS.ProcessEnv;
  outcome: string;
  reasonCode: string;
  codes: string[];
  message?: RegExp;
}

/** Measured-shape v2 exchanges covering every outcome class the hook must keep distinct. */
export const V2_OUTCOME_CASES: V2OutcomeCase[] = [
  {
    name: "a clean result passes",
    envelope: v2GruffEnvelope(),
    outcome: "pass",
    reasonCode: "completed-clean",
    codes: [],
  },
  {
    name: "file-scope and overlapping symbol findings surface while unrelated lines stay out",
    envelope: v2GruffEnvelope({
      findings: [
        v2GruffFinding("size.file-length", "file", 1, 1),
        v2GruffFinding("complexity.cyclomatic", "symbol", 2, 4),
        v2GruffFinding("naming.short", "symbol", 9, 9),
      ],
    }),
    outcome: "advisory",
    reasonCode: "findings-reported",
    codes: ["size.file-length", "complexity.cyclomatic"],
  },
  {
    name: "the finding cap keeps the first attributable finding",
    envelope: v2GruffEnvelope({
      findings: [
        v2GruffFinding("size.file-length", "file", 1, 1),
        v2GruffFinding("complexity.cyclomatic", "symbol", 3, 3),
      ],
    }),
    environment: { GRUFF_CODE_QUALITY_MAX_FINDINGS: "1" },
    outcome: "advisory",
    reasonCode: "findings-reported",
    codes: ["size.file-length"],
  },
  {
    name: "the severity floor leaves nothing to report",
    envelope: v2GruffEnvelope({
      findings: [
        {
          ...v2GruffFinding("naming.short", "symbol", 3, 3),
          severity: "advisory",
        },
      ],
    }),
    environment: { GRUFF_CODE_QUALITY_MIN_SEVERITY: "warning" },
    outcome: "pass",
    reasonCode: "completed-clean",
    codes: [],
  },
  {
    name: "exit 1 with a complete payload still reports its findings",
    envelope: v2GruffEnvelope({
      findings: [v2GruffFinding("complexity.cyclomatic", "symbol", 3, 3)],
    }),
    behavior: { exitStatus: 1 },
    outcome: "advisory",
    reasonCode: "findings-reported",
    codes: ["complexity.cyclomatic"],
  },
  {
    name: "exit 2 with a fatal diagnostic is a failed analysis, not malformed output",
    envelope: v2GruffEnvelope({
      run: V2_RUN_WITHOUT_ANALYSIS,
      diagnostics: [
        {
          type: "unreadable-input",
          severity: "fatal",
          file: null,
          line: null,
          message: "cannot read the operand",
        },
      ],
    }),
    behavior: {
      exitStatus: 2,
      standardError: "gruff-ts: cannot read the operand",
    },
    outcome: "unavailable",
    reasonCode: "hook-unavailable",
    codes: ["analyzer-failed"],
    message: /cannot read the operand/u,
  },
  {
    name: "a warning diagnostic without findings is reported",
    envelope: v2GruffEnvelope({
      diagnostics: [
        {
          type: "config",
          severity: "warning",
          file: null,
          line: null,
          message: "rule naming.short is deprecated",
        },
      ],
    }),
    outcome: "advisory",
    reasonCode: "findings-reported",
    codes: ["analyzer-diagnostic"],
    message: /rule naming\.short is deprecated/u,
  },
  {
    name: "an info diagnostic keeps a clean pass",
    envelope: v2GruffEnvelope({
      diagnostics: [
        {
          type: "config",
          severity: "info",
          file: null,
          line: null,
          message: "using defaults",
        },
      ],
    }),
    outcome: "pass",
    reasonCode: "completed-clean",
    codes: [],
  },
  {
    name: "a run that analysed no file is incomplete coverage",
    envelope: v2GruffEnvelope({ run: V2_RUN_WITHOUT_ANALYSIS }),
    outcome: "incomplete",
    reasonCode: "coverage-incomplete",
    codes: ["analyzer-analysed-nothing"],
  },
  {
    name: "a config-ignored file is not applicable",
    envelope: v2GruffEnvelope({
      run: V2_RUN_WITHOUT_ANALYSIS,
      ignored: {
        paths: [{ path: "src/sample.ts", source: "config", pattern: "src/**" }],
      },
    }),
    outcome: "advisory",
    reasonCode: "findings-reported",
    codes: ["analysis-not-applicable"],
  },
  {
    name: "malformed output is an invalid response",
    envelope: "not json",
    outcome: "incomplete",
    reasonCode: "output-invalid",
    codes: ["analyzer-response-invalid"],
  },
  {
    name: "a refused config with null diagnostics shows the analyzer's own message",
    envelope: v2GruffEnvelope({
      run: V2_RUN_WITHOUT_ANALYSIS,
      diagnostics: null,
      config: {
        schemaOk: false,
        error: {
          message: "missing schemaVersion",
          remediation: "regenerate the config",
        },
      },
    }),
    behavior: { exitStatus: 2 },
    outcome: "unavailable",
    reasonCode: "hook-unavailable",
    codes: ["analyzer-config-invalid"],
    message: /^missing schemaVersion$/u,
  },
  {
    name: "a timeout is incomplete",
    envelope: v2GruffEnvelope(),
    behavior: { delaySeconds: 2 },
    environment: { GRUFF_CODE_QUALITY_TIMEOUT_SECONDS: "1" },
    outcome: "incomplete",
    reasonCode: "execution-timeout",
    codes: ["analyzer-timeout"],
  },
];

/** Finding response for provider feedback: a file-scope warning and a line-3 advisory in src/sample.ts, with nothing suppressed. */
export const FINDING_GRUFF_CONTRACT_ENVELOPE =
  '{"contractVersion":"gruff.hook.v1","findings":[{"ruleId":"size.file-length","pillar":"size","severity":"warning","scope":"file","file":"src/sample.ts","line":1,"message":"file too long","remediation":"split it"},{"ruleId":"naming.short","pillar":"naming","severity":"advisory","scope":"line","file":"src/sample.ts","line":3,"message":"too short"}],"suppressed":{"count":0},"ignored":{"paths":[]},"config":{"schemaOk":true,"error":null}}';

/**
 * Install a mock analyzer that advertises its executable name under gruff.hook.v1 unless the test supplies its own capabilities.
 * Set capabilities explicitly when a custom executable name must still identify a standard analyzer.
 *
 * Other `hook` calls print the supplied envelope, if any, after the configured delay and stderr output. Other commands exit with status 2.
 * The mock logs each probe to gruff-capabilities.log and each analysis argument list to gruff-hook-args.log.
 *
 * @param root - temp project root the shim is installed under
 * @param envelope - hook JSON the mock emits from `hook --format json`. The default v1 result has two findings. An empty string suppresses output.
 * @param behavior - optional exit, stderr, delay, probe, executable name and directory. The default gruff-ts mock exits successfully.
 * @returns Absolute path to the mock's directory, normally node_modules/.bin under the project root.
 */
export function writeContractGruffBinary(
  root: string,
  envelope: string = DEFAULT_CONTRACT_ENVELOPE,
  behavior: {
    exitStatus?: number;
    standardError?: string;
    delaySeconds?: number;
    capabilities?: string;
    probeError?: string;
    probeStatus?: number;
    probeDelaySeconds?: number;
    binaryName?: string;
    binaryDirectory?: string;
  } = {},
): string {
  const binDir = join(root, behavior.binaryDirectory ?? "node_modules/.bin");
  const binaryName = behavior.binaryName ?? "gruff-ts";
  writeNodeAnalyzer(
    join(binDir, binaryName),
    `
if (args[0] === "hook" && args.includes("--capabilities")) {
  log("gruff-capabilities.log", "capabilities");
  const delay = ${(behavior.probeDelaySeconds ?? 0) * 1000};
  if (delay) await new Promise((finish) => setTimeout(finish, delay));
  process.stderr.write(${JSON.stringify(behavior.probeError ?? "")});
  print(${JSON.stringify(behavior.capabilities ?? V1_GRUFF_CAPABILITIES.replace("gruff-ts", binaryName))});
  process.exit(${behavior.probeStatus ?? 0});
}
if (args[0] !== "hook") process.exit(2);
log("gruff-hook-args.log", args.join(" "));
await new Promise((finish) => setTimeout(finish, ${(behavior.delaySeconds ?? 0) * 1000}));
const diagnostic = ${JSON.stringify(behavior.standardError ?? "")};
if (diagnostic) process.stderr.write(diagnostic + "\\n");
const envelope = ${JSON.stringify(envelope)};
// Every v2 port confirms in its reply that it used the edited lines.
const ranged = args.includes("--changed-ranges");
if (envelope) print(ranged ? envelope.replace('"mode":"full"', '"mode":"changed-ranges"') : envelope);
process.exit(${behavior.exitStatus ?? 0});
`,
  );
  return binDir;
}

/**
 * Read the files passed to the mock gruff binary.
 *
 * @param root - test root holding gruff-invocations.log
 * @returns analysed file paths in invocation order; a missing log file is the
 *   no-invocations fallback (empty list) while any other read error throws
 * @throws the read error for anything but a missing log
 */
export function readInvocations(root: string): string[] {
  try {
    const content = readFileSync(
      join(root, "gruff-invocations.log"),
      "utf-8",
    ).trim();
    return content.length > 0 ? content.split("\n") : [];
  } catch (error) {
    // A missing log means the simulated user action never reached Gruff, which is valid for skip and fail-open scenarios.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/**
 * Spawns the real provider launcher with finite input and private output captures.
 * Writes and removes temporary files around the Node and Bash child processes.
 *
 * @param payload - exact provider JSON, including intentionally malformed fixture shapes
 * @param responseMode - provider adaptation contract passed to the launcher
 * @returns unchanged process metadata plus captured provider feedback
 */
export function runProviderLauncher(payload: string, responseMode: string) {
  const captureDirectory = mkdtempSync(join(tmpdir(), "goat-gruff-launcher-"));
  copyHookTree(join(captureDirectory, "workflow/hooks"));
  copyHookTree(join(captureDirectory, ".goat-flow/hooks"), "installed");
  const selectedRunner = selectedHookPath(
    join(captureDirectory, "workflow/hooks/run-with-bash.mjs"),
  );
  const selectedScript = selectedHookPath(
    join(captureDirectory, "workflow/hooks/gruff-code-quality.sh"),
  );
  const payloadPath = join(captureDirectory, "stdin");
  const stdoutPath = join(captureDirectory, "stdout");
  const stderrPath = join(captureDirectory, "stderr");
  const descriptors: number[] = [];
  try {
    writeFileSync(payloadPath, payload, { flag: "wx", mode: 0o600 });
    // Nested Bash readers need EOF; Node-owned input pipes can leave them waiting.
    descriptors.push(openSync(payloadPath, "r"));
    for (const path of [stdoutPath, stderrPath]) {
      descriptors.push(openSync(path, "wx", 0o600));
    }
    const result = spawnSync(
      process.execPath,
      [selectedRunner, selectedScript, responseMode],
      {
        cwd: captureDirectory,
        encoding: "utf8",
        stdio: descriptors,
      },
    );
    return {
      ...result,
      stdout: readFileSync(stdoutPath, "utf8"),
      stderr: readFileSync(stderrPath, "utf8"),
    };
  } finally {
    for (const descriptor of descriptors) closeSync(descriptor);
    rmSync(captureDirectory, { recursive: true, force: true });
  }
}

/**
 * Writes a Gruff config, a clean analyzer shim and one source file into the package.
 * The shim runs a temporary program outside the package so the fixture does not add another source file to the scan.
 *
 * @param packageRoot - package directory to create; its analyzer logs argv beside the config
 * @param binaryDirectory - location relative to the package root, normally npm's local bin directory
 * @returns nothing; the package's files exist once this returns
 */
export function writeAnalysablePackage(
  packageRoot: string,
  binaryDirectory = "node_modules/.bin",
): void {
  writeContractGruffBinary(packageRoot, CLEAN_GRUFF_CONTRACT_ENVELOPE, {
    binaryDirectory,
  });
  writeFileSync(join(packageRoot, ".gruff-ts.yaml"), "rules: {}\n");
  mkdirSync(join(packageRoot, "src"), { recursive: true });
  writeFileSync(join(packageRoot, "src", "sample.ts"), "a\nb\nc\n");
}

/**
 * Writes distinct configured and local analyzers for two nested installs plus a decoy on PATH.
 * Sorted rule IDs give the test a stable list of the analyzers that ran, regardless of edit order.
 * Both analyzers in a project share its probe log, so counts accumulate across runs.
 *
 * @returns A function that runs the same edits with both overrides or only the first and returns the reply and cumulative probe counts.
 */
export function makeNestedAnalyzerRun() {
  const root = makeRoot();
  const owners = ["first", "second"];
  /** Install a mock and return its bin directory. Even the custom executable must advertise gruff-ts to accept TypeScript edits. */
  const install = (owner: string, binaryName: string, ruleId: string) => {
    const envelope = JSON.parse(CLEAN_GRUFF_CONTRACT_ENVELOPE);
    envelope.findings.push({
      ruleId,
      message: ruleId,
      file: "src/sample.ts",
      line: 3,
      severity: "warning",
    });
    return writeContractGruffBinary(owner, JSON.stringify(envelope), {
      binaryName,
      capabilities: V1_GRUFF_CAPABILITIES,
    });
  };
  const decoyBinDir = install(makeRoot(), "gruff-ts", "path.decoy");
  const override = ["    binaries:", "      ts: node_modules/.bin/custom-ts"];
  for (const owner of owners) {
    const ownerRoot = join(root, owner);
    writeAnalysablePackage(ownerRoot);
    install(ownerRoot, "gruff-ts", owner + ".local");
    install(ownerRoot, "custom-ts", owner + ".configured");
    if (owner === "first") writeOwnerGruffConfig(ownerRoot, override);
  }
  const edits = owners.map((owner) => ({
    file_path: owner + "/src/sample.ts",
  }));
  return (useSecondOverride: boolean) => {
    writeOwnerGruffConfig(
      join(root, "second"),
      useSecondOverride ? override : ["    enabled: true"],
    );
    const result = readMigratedGruffResult(
      runMigratedHook(
        root,
        {
          tool_name: "multi_replace_file_content",
          tool_input: { edits },
        },
        decoyBinDir + ":/usr/bin:/bin",
        { GRUFF_TS_BIN: "" },
      ),
    );
    const findings = result.findings as Array<{ code: string }>;
    return {
      outcome: result.outcome,
      codes: findings.map((finding) => finding.code).sort(),
      probes: owners.map(
        (owner) =>
          readFileSync(join(root, owner, "gruff-capabilities.log"), "utf8")
            .trim()
            .split("\n").length,
      ),
    };
  };
}

/**
 * Saves a nested install's Gruff settings the way a consumer's `.goat-flow/config.yaml` holds them.
 * It writes one config file under the given install root.
 *
 * @param installRoot - nested project that owns the edited files
 * @param gruffSettings - YAML lines nested under `hooks.gruff-code-quality`
 * @returns nothing; the install's `.goat-flow/config.yaml` holds the settings once this returns
 */
export function writeOwnerGruffConfig(
  installRoot: string,
  gruffSettings: string[],
): void {
  mkdirSync(join(installRoot, ".goat-flow"), { recursive: true });
  writeFileSync(
    join(installRoot, ".goat-flow", "config.yaml"),
    ["hooks:", "  gruff-code-quality:", ...gruffSettings, ""].join("\n"),
  );
}
