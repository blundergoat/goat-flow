/** Source inventory shared by registration, audit fixtures and playbook word budgets. */
import { readdirSync } from "node:fs";

const directory = new URL("../../workflow/skills/playbooks/", import.meta.url);
export const playbookFiles = readdirSync(directory, { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
  .map((entry) => entry.name)
  .sort();

// The directory README and the separately installed testing-pack index have their own contracts.
export const standalonePlaybooks = playbookFiles.filter(
  (name) => name !== "README.md" && name !== "skill-quality-testing.md",
);
