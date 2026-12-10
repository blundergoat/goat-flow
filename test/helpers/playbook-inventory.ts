/**
 * Lists the files goat-flow ships in `workflow/skills/playbooks/`, read from that source folder when a test imports this module.
 *
 * - Registration, audit-fixture and word-budget tests share it, so a playbook or script added there is checked without editing each test.
 * - Hidden files and subfolders are skipped; every other top-level file counts as shipped.
 */
import { readdirSync } from "node:fs";

const sourceDirectory = new URL(
  "../../workflow/skills/playbooks/",
  import.meta.url,
);
const sourceFiles = readdirSync(sourceDirectory, { withFileTypes: true })
  // A hidden file is an editor or OS leftover, such as a swap file or Finder metadata, not shipped playbook content.
  .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
  .map((entry) => entry.name)
  .sort();

// Every shipped Markdown file, including the README and the testing-pack index that the list below leaves out.
export const playbookFiles = sourceFiles.filter((name) => name.endsWith(".md"));

// A script that a playbook runs ships beside it, such as the recorder that manual-test-gif.md runs.
// It is installed and mirrored like a playbook, but has no README row, version stamp or audit registry entry.
export const playbookScripts = sourceFiles.filter(
  (name) => !name.endsWith(".md"),
);

// The directory README and the separately installed testing-pack index have their own contracts.
export const standalonePlaybooks = playbookFiles.filter(
  (name) => name !== "README.md" && name !== "skill-quality-testing.md",
);
