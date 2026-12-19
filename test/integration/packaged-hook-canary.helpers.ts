/**
 * Install a packed candidate and verify its public API and security guidance in isolated consumers.
 * The deadline canary separately copies the archived hook and runs a stalled analyzer.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs, {
  cpSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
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
