/**
 * Pairs each shared reference, playbook and playbook script that goat-flow ships with its copy in an installed project.
 *
 * - `goat-flow audit` drift checks use the pairs to report a copy that is missing or differs from its shipped source.
 * - Reference and integrity checks read and list shipped Markdown here, to trace an installed link to its source or flag a file setup never installs.
 * - A missing or unreadable package file reads as null, and an unreadable folder adds no entries, so one bad path does not end the audit.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { posix as pathPosix, relative, resolve, sep } from "node:path";

/**
 * Pair one shipped workflow file with the project copy inspected by drift checks.
 *
 * The template path identifies the source available in the goat-flow package.
 * The installed path identifies the file the project owner can repair.
 */
export interface ArtifactMirrorSpec {
  // Canonical path relative to the goat-flow package root.
  template: string;
  // Installed path relative to the audited project root.
  installed: string;
}

// Root under a project where shared skill documents are installed.
export const INSTALLED_SHARED_ROOT = ".goat-flow/skill-docs";

// Canonical directories holding shared meta references and on-demand playbooks.
export const TEMPLATE_SHARED_ROOTS = [
  "workflow/skills/reference",
  "workflow/skills/playbooks",
] as const;

// Use this mapping only when installation keeps the filename. Files renamed during installation need an explicit pair.
function sharedFileMirrors(
  templateDirectory: string,
  installedDirectory: string,
  filenames: readonly string[],
): ArtifactMirrorSpec[] {
  return filenames.map((filename) => ({
    template: pathPosix.join(templateDirectory, filename),
    installed: pathPosix.join(installedDirectory, filename),
  }));
}

/** Drift checks compare these shipped files with their installed copies, including scripts that the Markdown link check skips. */
export const SHARED_ARTIFACT_MIRRORS: readonly ArtifactMirrorSpec[] = [
  ...sharedFileMirrors("workflow/skills/reference", INSTALLED_SHARED_ROOT, [
    "README.md",
    "skill-preamble.md",
    "skill-conventions.md",
  ]),
  ...sharedFileMirrors(
    "workflow/skills/playbooks",
    `${INSTALLED_SHARED_ROOT}/playbooks`,
    [
      "README.md",
      "ai-image-creation.md",
      "answering-review-comments.md",
      "manual-test-gif.md",
      // The recorder that manual-test-gif.md runs: a script, compared with its source as text like the documents around it.
      "manual-test-gif-capture.py",
      "browser-use.md",
      "code-comments.md",
      "github-bug-issues.md",
      "ticket-notes.md",
      "gruff-code-quality.md",
      "hook-policy-testing.md",
      "naming-and-placement.md",
      "observability.md",
      "changelog.md",
      "page-capture.md",
      "cypress.md",
      "release-notes.md",
      "semgrep.md",
      "gitleaks.md",
      "security-regression-testing.md",
      "passive-runtime-evidence.md",
      "dependabot.md",
      "vulnerability-report-triage.md",
      "security-incident-handoff.md",
      "actionlint.md",
      "skill-playbook-authoring-sync.md",
      "test-selection.md",
      "agent-instruction-files.md",
      "writing-agent-facing-instructions.md",
      "writing-fidelity-audit.md",
      "writing-sentence-diagnostics.md",
      "writing-structure-diagnostics.md",
      "writing-human-facing-prose.md",
    ],
  ),
  {
    template: "workflow/skills/playbooks/skill-quality-testing.md",
    installed: `${INSTALLED_SHARED_ROOT}/skill-quality-testing/README.md`,
  },
  ...sharedFileMirrors(
    "workflow/skills/playbooks/skill-quality-testing",
    `${INSTALLED_SHARED_ROOT}/skill-quality-testing`,
    ["tdd-iteration.md", "adversarial-framing.md", "deployment.md"],
  ),
];

/**
 * Read one canonical UTF-8 source without aborting the wider audit.
 * Drift checks report a missing source. Link and integrity checks skip the same file to avoid duplicate findings.
 *
 * @param templateRoot - package or fixture root; an empty value resolves relative to the current working directory
 * @param relativePath - source path within that root; an empty value selects the root itself
 * @returns - source text, or null when the package cannot provide a readable file
 */
export function readTemplateText(
  templateRoot: string,
  relativePath: string,
): string | null {
  const absolutePath = resolve(templateRoot, relativePath);

  if (!existsSync(absolutePath)) return null;
  try {
    return readFileSync(absolutePath, "utf8");
  } catch {
    // For example, a package file can become unreadable during an upgrade; report it as unavailable.
    return null;
  }
}

/**
 * List canonical Markdown below one workflow directory with stable POSIX paths.
 * An unreadable directory contributes no paths, so the result can cover only part of the package.
 *
 * @param templateRoot - package or fixture root; an empty value resolves relative to the current working directory
 * @param relativeRoot - workflow directory to scan; empty means the package root itself
 * @returns - sorted Markdown paths; empty means no Markdown files were found in readable directories
 */
export function listTemplateMarkdown(
  templateRoot: string,
  relativeRoot: string,
): string[] {
  const markdownPaths: string[] = [];
  const absoluteRoot = resolve(templateRoot, relativeRoot);

  /** Include nested reference packs so the link check reaches documents below a skill's top directory. */
  function visitDirectory(absoluteDirectory: string): void {
    let entries;
    try {
      entries = readdirSync(absoluteDirectory, { withFileTypes: true });
    } catch {
      // A partial package extraction may omit a directory; skip its entries and keep listing the readable folders.
      return;
    }

    for (const entry of entries) {
      const absoluteEntry = resolve(absoluteDirectory, entry.name);

      if (entry.isDirectory()) {
        visitDirectory(absoluteEntry);
        continue;
      }

      // Non-Markdown support files are outside this documentation-integrity contract.
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      markdownPaths.push(
        relative(templateRoot, absoluteEntry).split(sep).join("/"),
      );
    }
  }

  visitDirectory(absoluteRoot);
  return markdownPaths.sort();
}
