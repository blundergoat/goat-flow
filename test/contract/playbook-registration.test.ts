/** Check the source directory independently of the registries that install and audit it. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { describe, it } from "node:test";
import { SHARED_ARTIFACT_MIRRORS } from "../../src/cli/audit/artifact-templates.js";
import { STANDALONE_PLAYBOOK_FILES } from "../../src/cli/audit/skill-docs-contract.js";
import {
  playbookFiles,
  playbookScripts,
  standalonePlaybooks,
} from "../helpers/playbook-inventory.js";

const sourceDir = "workflow/skills/playbooks";
const installedDir = ".goat-flow/skill-docs/playbooks";
const packIndex = ".goat-flow/skill-docs/skill-quality-testing/README.md";

/** The testing pack installs its top-level source as its own README. */
function installedPath(name: string): string {
  return name === "skill-quality-testing.md"
    ? packIndex
    : `${installedDir}/${name}`;
}

/** Limit manifest and mirror comparisons to the playbook directory and the pack index. */
function isPlaybookPath(path: string): boolean {
  return posix.dirname(path) === installedDir || path === packIndex;
}

/**
 * List missing and orphan rows, sorted so the report is stable.
 * A missing row prevents enrollment; an orphan row sends consumers to a nonexistent source.
 */
function differences(expected: string[], actual: readonly string[]): string[] {
  return [
    ...expected
      .filter((row) => !actual.includes(row))
      .map((row) => `missing ${row}`),
    ...actual
      .filter((row) => !expected.includes(row))
      .map((row) => `orphan ${row}`),
  ].sort();
}

type Registries = Record<
  "required" | "ownership" | "mirrors" | "audit",
  readonly string[]
>;

/** Compare all four enrollment surfaces against an independent listing of canonical files. */
function missingRegistrations(
  files: string[],
  standalone: string[],
  rows: Registries,
) {
  const installed = files.map(installedPath);
  const pairs = files.map(
    (name) => `${sourceDir}/${name} -> ${installedPath(name)}`,
  );
  return {
    required: differences(installed, rows.required),
    ownership: differences(
      pairs.map((pair) => `system-owned: ${pair}`),
      rows.ownership,
    ),
    mirrors: differences(pairs, rows.mirrors),
    audit: differences(standalone.map(installedPath), rows.audit),
  };
}

const emptyRows = { required: [], ownership: [], mirrors: [], audit: [] };
describe("playbook registration", () => {
  it("registers each source file under its installed name", () => {
    const manifest = JSON.parse(
      readFileSync(
        new URL("../../workflow/manifest.json", import.meta.url),
        "utf8",
      ),
    ) as {
      required_files: string[];
      file_ownership: Record<string, { ownership: string; source?: string }>;
    };
    const mirrors = SHARED_ARTIFACT_MIRRORS.filter(
      ({ template, installed }) =>
        posix.dirname(template) === sourceDir || isPlaybookPath(installed),
    ).map(({ template, installed }) => `${template} -> ${installed}`);
    const ownership = Object.entries(manifest.file_ownership)
      .filter(
        ([path, row]) =>
          isPlaybookPath(path) || posix.dirname(row.source ?? "") === sourceDir,
      )
      .map(([path, row]) => `${row.ownership}: ${row.source} -> ${path}`);
    // A script beside a playbook is installed and mirrored like one; only Markdown playbooks join the audit registry.
    const sourceFiles = [...playbookFiles, ...playbookScripts];
    assert.deepEqual(
      missingRegistrations(sourceFiles, standalonePlaybooks, {
        required: manifest.required_files.filter(isPlaybookPath),
        ownership,
        mirrors,
        audit: STANDALONE_PLAYBOOK_FILES,
      }),
      emptyRows,
    );
  });

  // Use one real shipped mapping to isolate omissions from filesystem or parser behaviour.
  const files = ["page-capture.md"];
  const path = installedPath(files[0]);
  const pair = `${sourceDir}/page-capture.md -> ${path}`;
  const owner = `system-owned: ${pair}`;
  const complete = {
    required: [path],
    ownership: [owner],
    mirrors: [pair],
    audit: [path],
  };

  it("flags an omitted source in every affected registry", () => {
    assert.deepEqual(missingRegistrations(files, files, emptyRows), {
      required: [`missing ${path}`],
      ownership: [`missing ${owner}`],
      mirrors: [`missing ${pair}`],
      audit: [`missing ${path}`],
    });
  });

  it("identifies the one incomplete registry", () => {
    assert.deepEqual(
      missingRegistrations(files, files, { ...complete, audit: [] }),
      {
        ...emptyRows,
        audit: [`missing ${path}`],
      },
    );
  });

  it("flags a registration whose source file is absent", () => {
    assert.deepEqual(
      missingRegistrations([], [], { ...emptyRows, mirrors: [pair] }),
      {
        ...emptyRows,
        mirrors: [`orphan ${pair}`],
      },
    );
  });
});
