/**
 * Install a packed candidate and verify its public API and security guidance in isolated consumers.
 * The deadline canary separately copies the archived hook and runs a stalled analyzer.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs, {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import ts from "typescript";
import { getHookSpec } from "../../src/cli/server/hooks-registry.js";

// Keep the expected guides independent of the package manifest so an omitted entry cannot shrink the check.
export const SECURITY_PLAYBOOKS = [
  ".goat-flow/skill-docs/playbooks/semgrep.md",
  ".goat-flow/skill-docs/playbooks/gitleaks.md",
  ".goat-flow/skill-docs/playbooks/security-regression-testing.md",
  ".goat-flow/skill-docs/playbooks/passive-runtime-evidence.md",
  ".goat-flow/skill-docs/playbooks/dependabot.md",
  ".goat-flow/skill-docs/playbooks/vulnerability-report-triage.md",
  ".goat-flow/skill-docs/playbooks/security-incident-handoff.md",
];

/**
 * Compare the project's security guidance byte for byte with the package that supplied the installer.
 * A working link can still point to an older copy after an upgrade.
 *
 * @param project - disposable project after the installer runs
 * @param packedPackageRoot - extracted package that supplied the installer
 * @param skillsDirectory - directory under the project root where the selected agent reads skills
 */
export function assertInstalledSecurityGuidance(
  project: string,
  packedPackageRoot: string,
  skillsDirectory: ".claude/skills" | ".agents/skills",
): void {
  // All agents share one playbook directory. The installer keeps each guide's filename.
  for (const path of [
    ...SECURITY_PLAYBOOKS,
    ".goat-flow/skill-docs/playbooks/README.md",
  ]) {
    assert.deepEqual(
      readFileSync(join(project, path)),
      readFileSync(
        join(packedPackageRoot, "workflow/skills/playbooks", basename(path)),
      ),
      path,
    );
  }

  // The skill lives under the agent's own directory and keeps the package's references subdirectory.
  for (const file of [
    "SKILL.md",
    "references/common-threats.md",
    "references/identity-and-data.md",
    "references/file-upload-and-paths.md",
    "references/supply-chain-and-cicd.md",
    "references/project-policy-template.md",
  ]) {
    const path = join(skillsDirectory, "goat-security", file);
    assert.deepEqual(
      readFileSync(join(project, path)),
      readFileSync(
        join(packedPackageRoot, "workflow/skills/goat-security", file),
      ),
      path,
    );
  }
}

/**
 * Spawn npm using its native JavaScript entry on Windows, where command shims require a shell.
 * Side effects: writes a tarball or installs it in a disposable consumer.
 *
 * @param cwd - checkout for pack or empty consumer for install
 * @param args - npm arguments including the operation and destination
 * @returns npm stdout after a successful command
 */
export function runPackageNpm(cwd: string, args: string[]): string {
  const windows = process.platform === "win32";
  const npmCli = join(
    dirname(process.execPath),
    "node_modules",
    "npm",
    "bin",
    "npm-cli.js",
  );
  const result = spawnSync(
    windows ? process.execPath : "npm",
    windows ? [npmCli, ...args] : args,
    {
      cwd,
      encoding: "utf8",
      timeout: 120_000,
    },
  );
  assert.equal(
    result.status,
    0,
    result.error?.message || result.stderr || result.stdout,
  );
  return result.stdout;
}

/**
 * Track the test file's disposable package workspaces until its teardown.
 * Packing writes the current checkout's tarball inside a tracked workspace, next to any extracted package.
 *
 * @param projectRoot - built checkout to package
 * @returns workspace creation, archive preparation and explicit teardown for the owning suite
 */
export function createPackedPackageWorkspaces(projectRoot: string) {
  const disposablePackagePaths: string[] = [];

  /**
   * Create one isolated package workspace and register it for test cleanup.
   * Use when npm pack or extraction must not leave release artifacts in the repository.
   *
   * @param workspaceName - non-empty case label in the temp folder prefix; an empty label hides which test created a leftover folder
   * @returns Absolute disposable path; never empty after the operating system creates it.
   */
  function makeDisposablePackageWorkspace(workspaceName: string): string {
    const disposablePackagePath = mkdtempSync(
      join(tmpdir(), `goat-flow-${workspaceName}-`),
    );
    disposablePackagePaths.push(disposablePackagePath);
    return disposablePackagePath;
  }

  /** Produce a real archive even when prepublishOnly inherited npm_config_dry_run. */
  function packCandidate() {
    const directory = makeDisposablePackageWorkspace("packed-hook-canary");
    const output = runPackageNpm(projectRoot, [
      "pack",
      "--json",
      "--ignore-scripts",
      "--dry-run=false",
      "--pack-destination",
      directory,
    ]);
    const [record] = JSON.parse(output) as Array<{
      filename: string;
      files: { path: string }[];
    }>;
    assert.ok(record?.filename && record.files.length);
    return {
      archive: join(directory, basename(record.filename)),
      files: record.files.map((file) => file.path),
    };
  }

  /** Removes the test's workspace directories from the filesystem after its checks finish, including their extracted archives. */
  function cleanUp() {
    for (const disposablePackagePath of disposablePackagePaths) {
      rmSync(disposablePackagePath, { recursive: true, force: true });
    }
  }
  return {
    makeDisposablePackageWorkspace,
    packCandidate,
    cleanUp,
  };
}

/**
 * Spawns the disposable npm-style command exactly where a package user would run it.
 * Use for version, fresh-install, and hook-sync checks against archived CLI bytes.
 *
 * @param packedCliLaunchPath - non-empty bin link or declared JavaScript entry; empty cannot start the package
 * @param cliArguments - user-entered CLI arguments; empty means the package should show its default flow
 *
 * @param workingDirectoryPath - existing user cwd; empty would make root resolution meaningless
 * @param environment - process environment when a consumer runs under a restricted launch policy
 * @returns Captured process result; empty output is valid only when the selected command is silent.
 */
export function runPackedCli(
  packedCliLaunchPath: string,
  cliArguments: string[],
  workingDirectoryPath: string,
  environment: NodeJS.ProcessEnv = process.env,
) {
  return spawnSync(process.execPath, [packedCliLaunchPath, ...cliArguments], {
    cwd: workingDirectoryPath,
    encoding: "utf8",
    env: environment,
    timeout: 120_000,
  });
}

/**
 * Walk an old install through Sync's review as a user would: `hooks sync` refuses, the Hooks page approves, and a second sync converges.
 *
 * For example, a user upgrading a 1.16.0 Codex project has no saved install hashes, so its registered launcher needs that review first.
 * Starts child processes that replace reviewed files in the disposable project.
 *
 * @param packedPackageRoot - extracted package whose handler performs the review; empty cannot locate that handler
 * @param packedCliLaunchPath - archived CLI entry; empty cannot start the user's Sync command
 *
 * @param projectPath - existing disposable install; empty would lose the selected-project boundary
 * @param reviewPaths - files the review must list, in Sync's order; the retired launcher comes first while a registration names it
 * @returns final CLI result; empty output is valid when Sync finishes silently
 */
export function reviewAndSyncPackedHooks(
  packedPackageRoot: string,
  packedCliLaunchPath: string,
  projectPath: string,
  reviewPaths: readonly string[],
) {
  const priorFiles = [".codex/hooks.json", ...reviewPaths];
  const priorBytes = priorFiles.map((file) =>
    readFileSync(join(projectPath, file)),
  );
  const refused = runPackedCli(
    packedCliLaunchPath,
    ["hooks", "sync", projectPath],
    projectPath,
  );
  assert.equal(refused.status, 1, refused.stderr || refused.stdout);
  assert.match(refused.stderr, /review and explicitly replace/u);
  // Asking for review must preserve the user's launcher and provider configuration.
  for (const [index, file] of priorFiles.entries()) {
    assert.deepEqual(readFileSync(join(projectPath, file)), priorBytes[index]);
  }
  const registrarUrl = pathToFileURL(
    join(packedPackageRoot, "dist/cli/server/hook-registrar.js"),
  ).href;
  const reviewed = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import assert from "node:assert/strict";
    const { syncHookStates } = await import(${JSON.stringify(registrarUrl)});
    const projectPath = ${JSON.stringify(projectPath)};
    let review;
    // An old launcher without recorded install history requires the user's replacement review.
    try { syncHookStates(projectPath); } catch (error) { review = error.details; }
    assert.equal(review?.code, "hook-replacement-required");
    assert.deepEqual(review.paths, ${JSON.stringify(reviewPaths)});
    assert.equal(review.replacementAvailable, true);
    syncHookStates(projectPath, { replace: true, confirmationIdentity: review.confirmationIdentity });
  `,
    ],
    { cwd: projectPath, encoding: "utf8", timeout: 120_000 },
  );
  assert.equal(reviewed.status, 0, reviewed.stderr || reviewed.stdout);
  return runPackedCli(
    packedCliLaunchPath,
    ["hooks", "sync", projectPath],
    projectPath,
  );
}

/**
 * Read an exact prior-release file for a real upgrade fixture.
 *
 * Use when migration behavior must not be approximated from current source.
 * Side effects: starts a read-only Git process without changing the checkout.
 *
 * @param projectRoot - checkout whose release tags supply the fixture
 * @param releaseVersion - release version used to select the exact `v`-prefixed tag
 *
 * @param relativePath - non-empty tagged file path; empty cannot identify prior release bytes
 * @returns Tagged bytes, or `null` when a shallow checkout cannot provide the release fixture.
 */
export function readTaggedReleaseFile(
  projectRoot: string,
  releaseVersion: string,
  relativePath: string,
): string | null {
  const taggedFileResult = spawnSync(
    "git",
    ["show", `v${releaseVersion}:${relativePath}`],
    {
      cwd: projectRoot,
      encoding: "utf8",
    },
  );
  // A shallow checkout cannot claim that an exact tagged migration scenario ran.
  return taggedFileResult.status === 0 ? taggedFileResult.stdout : null;
}

/**
 * Verify that a fresh archived install publishes the smoke corpus and supports only the smoke self-test.
 *
 * @param project - disposable checkout after the package installs both guards
 * @param packedPackageRoot - archive whose smoke corpus is the expected installed copy
 * @param environment - restricted consumer environment used to launch the installed guards
 * @returns corpus path and matching bytes for the later Sync and audit checks
 */
export function assertInstalledSmokePolicy(
  project: string,
  packedPackageRoot: string,
  environment: NodeJS.ProcessEnv,
) {
  const template = join(packedPackageRoot, "workflow/hooks/deny-dangerous");
  assert.equal(existsSync(join(template, "corpus.json")), false);
  const smoke = readFileSync(join(template, "corpus.smoke.json"));
  assert.equal(JSON.parse(smoke.toString()).rows.length, 170);
  const corpusPath = ".goat-flow/hooks/deny-dangerous/corpus.json";
  const installed = join(project, corpusPath);
  assert.deepEqual(readFileSync(installed), smoke);
  for (const policy of ["deny-dangerous", "deny-git-mutations"]) {
    const script = join(project, ".goat-flow/hooks", policy + ".mjs");
    const probe = runPackedCli(
      script,
      ["--self-test=smoke"],
      project,
      environment,
    );
    assert.equal(probe.status, 0, probe.stderr);
    assert.match(probe.stdout, /PASS:.*mode=smoke/u);
    for (const mode of ["--self-test", "--self-test=full"]) {
      const full = runPackedCli(script, [mode], project, environment);
      assert.equal(full.status, 1, full.stderr);
      assert.match(full.stderr, /smoke-only/u);
      assert.doesNotMatch(full.stdout + full.stderr, /PASS:/u);
    }
  }
  return { corpusPath, installed, smoke };
}

/**
 * Run the installed policy under the same process restriction as the archived installer.
 * The journal must record the process guard loading and no attempts to launch shell tools.
 *
 * @param project - disposable Codex checkout containing the installed guard
 * @param environment - restricted consumer environment with its own process journal
 */
export function assertPackagedPolicyProcessGuard(
  project: string,
  environment: NodeJS.ProcessEnv,
): void {
  // Run the installed policy script directly under the restricted environment, so the spawn journal below also covers policy runs.
  for (const [command, status] of [
    ["echo safe", 0],
    ["rm -rf /", 2],
  ] as const) {
    const candidate = spawnSync(
      process.execPath,
      [join(project, ".goat-flow/hooks/deny-dangerous.mjs"), "--root", project],
      {
        cwd: project,
        env: environment,
        encoding: "utf8",
        input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
      },
    );
    assert.equal(
      candidate.status,
      status,
      candidate.stderr || candidate.stdout,
    );
  }
  const journal = readFileSync(environment.GOAT_TEST_SPAWN_LOG ?? "", "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { event: string });
  assert.ok(journal.some((entry) => entry.event === "loaded"));
  assert.equal(
    journal.filter((entry) => entry.event === "denied").length,
    0,
    "archived installer and candidate policy must launch no shell tools",
  );
}

/**
 * Resolve links before checking that a package, entry point or dependency stays inside its expected directory.
 * The native form also expands a Windows short temp name such as RUNNER~1, which TypeScript reports in long form.
 */
function assertConsumerPath(root: string, path: string): void {
  const rel = relative(realpathSync.native(root), realpathSync.native(path));
  assert.ok(
    !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep),
    path,
  );
}

/**
 * Install the tarball into an empty project and check the inventory npm actually delivered.
 * Invariant: the bin, entry point and runtime dependencies must resolve inside this consumer.
 * Side effects: writes a package manifest and runs npm install in the disposable directory.
 *
 * @param consumer - temporary directory outside the checkout
 * @param candidate - tarball and file inventory returned by npm pack
 * @returns real package root and launch path for the restricted CLI probe
 */
export function installPackedCandidate(
  consumer: string,
  { archive, files }: { archive: string; files: string[] },
) {
  writeFileSync(
    join(consumer, "package.json"),
    JSON.stringify({ private: true }),
  );
  runPackageNpm(consumer, [
    "install",
    "--ignore-scripts",
    "--omit=optional",
    "--dry-run=false",
    "--no-audit",
    "--no-fund",
    archive,
  ]);
  const modules = join(consumer, "node_modules");
  const packedPackageRoot = join(modules, "@blundergoat", "goat-flow");
  assertConsumerPath(consumer, packedPackageRoot);
  const manifestPath = join(packedPackageRoot, "package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const entry = join(packedPackageRoot, manifest.bin["goat-flow"]);
  assertConsumerPath(packedPackageRoot, entry);
  const bin = join(
    modules,
    ".bin",
    process.platform === "win32" ? "goat-flow.cmd" : "goat-flow",
  );
  assertConsumerPath(consumer, bin);
  // Windows launches the declared target directly under the process guard, without a command shell.
  if (process.platform !== "win32")
    assert.equal(realpathSync(bin), realpathSync(entry));
  else
    assert.ok(
      readFileSync(bin, "utf8")
        .replaceAll("\\", "/")
        .includes(manifest.bin["goat-flow"]),
    );
  const installed = fs
    .readdirSync(packedPackageRoot, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile())
    .map((file) =>
      relative(packedPackageRoot, join(file.parentPath, file.name))
        .split(sep)
        .join("/"),
    )
    .filter((path) => !path.startsWith("node_modules/"));
  assert.deepEqual(installed.sort(), files.sort());
  const resolveFromPackage = createRequire(manifestPath).resolve;
  assertConsumerPath(
    packedPackageRoot,
    createRequire(join(consumer, "package.json")).resolve(
      "@blundergoat/goat-flow",
    ),
  );
  for (const dependency of Object.keys(manifest.dependencies)) {
    assertConsumerPath(consumer, resolveFromPackage(dependency));
  }
  return {
    packedPackageRoot,
    packedCliLaunchPath: process.platform === "win32" ? entry : bin,
  };
}

/**
 * Compile both consumer module formats with the repository compiler, then run their emitted JS.
 * Invariant: only TypeScript's standard library may resolve outside the installed package.
 * Side effects: writes fixtures and compiled output, then spawns Node twice.
 *
 * @param consumer - directory containing only the installed package and its dependencies
 * @param packageRoot - package whose declarations must supply the public types
 * @param environment - restricted environment used for the installed CLI
 */
export function verifyInstalledLibrary(
  consumer: string,
  packageRoot: string,
  environment: NodeJS.ProcessEnv,
): void {
  const name = "@blundergoat/goat-flow";
  const types = `
    import type {
      AgentId, AgentProfile, ProjectFacts, AgentFacts, SharedFacts, StackInfo, ReadonlyFS, CLIOptions
    } from "${name}";
    type PublicTypes = [AgentId, AgentProfile, ProjectFacts, AgentFacts, SharedFacts, StackInfo, ReadonlyFS, CLIOptions];
    type Signature = (root: string, options?: { boundedReads?: boolean }) => ReadonlyFS;
  `;
  const check = `
    const read: Signature = createFS;
    const result: ReadonlyFS = createFS(".", { boundedReads: true });
    if (result.readFile("input.txt") !== "installed consumer") throw new Error("createFS read failed");
  `;
  const esm = join(consumer, "consumer.mts");
  const commonjs = join(consumer, "consumer.cts");
  writeFileSync(join(consumer, "input.txt"), "installed consumer");
  writeFileSync(esm, `${types} import { createFS } from "${name}"; ${check}`);
  writeFileSync(
    commonjs,
    `${types}
    async function run() {
      const { createFS } = await import("${name}");
      ${check}
    }
    void run();
  `,
  );
  // A program built directly from the fixture files cannot inherit checkout tsconfig paths or ambient types.
  const program = ts.createProgram([esm, commonjs], {
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    strict: true,
    skipLibCheck: false,
    types: [],
    lib: ["lib.es2022.d.ts"],
    noEmitOnError: true,
  });
  const result = program.emit();
  assert.equal(
    result.emitSkipped,
    false,
    ts.formatDiagnostics(result.diagnostics, {
      getCanonicalFileName: (name) => name,
      getCurrentDirectory: () => consumer,
      getNewLine: () => "\n",
    }),
  );
  // TypeScript reports final paths, but the temp root may be a link such as macOS /var to /private/var or a Windows short name.
  const canonicalPackageRoot = realpathSync.native(packageRoot);
  const declarations = program
    .getSourceFiles()
    .filter(
      (file) =>
        file.isDeclarationFile && !program.isSourceFileDefaultLibrary(file),
    )
    .map((file) => {
      assertConsumerPath(packageRoot, file.fileName);
      return relative(canonicalPackageRoot, realpathSync.native(file.fileName))
        .split(sep)
        .join("/");
    });
  assert.deepEqual(declarations.sort(), [
    "dist/cli/facts/fs.d.ts",
    "dist/cli/index.d.ts",
    "dist/cli/types.d.ts",
  ]);
  for (const file of ["consumer.mjs", "consumer.cjs"]) {
    const run = spawnSync(process.execPath, [file], {
      cwd: consumer,
      env: environment,
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
  }
}

/** Deadline the packed Codex Gruff launcher enforces; tests check it stays below Codex's own timeout so the user still sees feedback. */
export const CODEX_GRUFF_LAUNCHER_DEADLINE_MS = 75_000;

/** Launch contract a Codex PostToolUse Gruff hook passes to the launcher, ending in the deadline above. */
const CODEX_GRUFF_LAUNCH_CONTRACT = `codex:gruff:goat-flow.hook-result.v1:post-tool:1:${CODEX_GRUFF_LAUNCHER_DEADLINE_MS}`;

/**
 * Writes the packaged hook and a deliberately slow analyzer into a temporary project to test the deadline users get after installation.
 *
 * @param packedPackageRoot - Directory containing the extracted npm package. An empty path would use the current directory.
 * @param disposableConsumerPath - Temporary project that receives the hook. An empty path would write under the current directory.
 * @returns Path to the copied launcher in the temporary project.
 */
export function installPackedCanaryBytes(
  packedPackageRoot: string,
  disposableConsumerPath: string,
): string {
  const installedHookDirectoryPath = join(
    disposableConsumerPath,
    ".goat-flow",
    "hooks",
  );
  mkdirSync(installedHookDirectoryPath, { recursive: true });
  // Take the file list from the hook registry, so the canary copies packed files instead of borrowing source-checkout modules.
  const gruffHookSpec = getHookSpec("gruff-code-quality");
  // A missing registry row means the Gruff hook was renamed or removed, so the canary fails here instead of installing nothing.
  assert.ok(gruffHookSpec);
  // Copy each file a real installation of this hook receives, keeping its subfolder.
  for (const file of gruffHookSpec.scriptFiles) {
    const destination = join(installedHookDirectoryPath, file);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(join(packedPackageRoot, "workflow", "hooks", file), destination);
  }
  writeFileSync(
    join(installedHookDirectoryPath, "canary-stall.mjs"),
    [
      "// Native analyzer fixture",
      "// Simulates packaged analyzer work that exceeds the user's feedback deadline.",
      "// Keeps the child alive so archived launcher bytes must stop it and explain why.",
      "// Use only inside this disposable package installation canary.",
      "await new Promise((resolve) => setTimeout(resolve, 5000));",
      "",
    ].join("\n"),
  );
  return join(installedHookDirectoryPath, "run-hook.mjs");
}

/**
 * Spawns the installed launcher with a short deadline to capture the timeout message a Codex user sees.
 *
 * @param disposableConsumerPath - Temporary project containing the installed hooks. Pass the same directory used for installation.
 * @param packedLauncherPath - Path returned by installation. A missing launcher makes Node exit with a module-not-found error, so no deadline runs.
 * @returns Process status and captured output. Empty stdout means the host received no feedback on that channel.
 */
export function runPackedDeadlineCanary(
  disposableConsumerPath: string,
  packedLauncherPath: string,
) {
  return spawnSync(
    process.execPath,
    [
      packedLauncherPath,
      ".goat-flow/hooks/canary-stall.mjs",
      CODEX_GRUFF_LAUNCH_CONTRACT,
    ],
    {
      cwd: disposableConsumerPath,
      encoding: "utf8",
      // A 25 ms launch deadline makes the 5-second stall time out at once; the 2-second spawn timeout ends a launcher that never stops it.
      env: {
        ...process.env,
        GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS: "25",
      },
      timeout: 2_000,
    },
  );
}
