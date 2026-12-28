/** Check the source directory independently of the registries that install and audit it. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { describe, it } from "node:test";
import { SHARED_ARTIFACT_MIRRORS } from "../../src/cli/audit/artifact-templates.js";
import {
  STANDALONE_PLAYBOOK_FILES,
  WEB_UI_READ_RULE,
} from "../../src/cli/audit/skill-docs-contract.js";
import { loadManifest } from "../../src/cli/manifest/manifest.js";
import {
  playbookFiles,
  playbookScripts,
  standalonePlaybooks,
} from "../helpers/playbook-inventory.js";
import {
  readMarkdownSection,
  readProjectFile,
} from "./skill-hardening.helpers.js";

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
  it("puts the web UI rule and capture exception in READ and setup guidance", () => {
    const instructions = [
      "AGENTS.md",
      "CLAUDE.md",
      ".github/copilot-instructions.md",
      "workflow/setup/reference/execution-loop.md",
      ...["codex", "claude", "copilot", "antigravity"].map(
        (agent) => `workflow/setup/agents/${agent}.md`,
      ),
    ];
    const setup = readMarkdownSection(
      "workflow/setup/02-instruction-file.md",
      "Canonical audit snippets",
    );
    const rule = setup
      .split("\n")
      .find((line) => line.startsWith(`> ${WEB_UI_READ_RULE}`))
      ?.slice(2);
    assert.ok(rule?.includes("Skip capture-only requests."));
    const missing = instructions.filter((path) => {
      const read = readProjectFile(path).match(
        /### READ\n([\s\S]*?)### SCOPE/,
      )?.[1];
      return !read?.split("\n").some((line) => line.trim() === `- ${rule}`);
    });
    assert.deepEqual(missing, []);
  });

  for (const [skill, task] of Object.entries({
    plan: "planning web UI",
    review: "reviewing web UI",
    qa: "selecting web UI checks",
  })) {
    it(`routes goat-${skill} to the UI guide in Step 0`, () => {
      const body = readProjectFile(`workflow/skills/goat-${skill}/SKILL.md`);
      const intake = body.match(/## Step 0 - [^\n]+\n([\s\S]*?)\n## /)?.[1];
      const route = `Before ${task}, read \`${installedPath("ui-ux-design.md")}\``;
      assert.ok(
        intake?.split("\n").some((line) => line.startsWith(route)),
        route,
      );
    });
  }

  it("routes goat-debug web UI fixes to the UI guide in the D3 plan", () => {
    const body = readProjectFile("workflow/skills/goat-debug/SKILL.md");
    const fixPlan = body.match(/### D3 - [^\n]+\n([\s\S]*?)\n### /)?.[1];
    const route = `Before planning a web UI fix, read \`${installedPath("ui-ux-design.md")}\``;
    assert.ok(
      fixPlan?.split("\n").some((line) => line.startsWith(route)),
      route,
    );
  });

  it("checks the web UI trigger and installed path for drift between agents", () => {
    const phrases = loadManifest()
      .instruction_file.parity_phrases.filter(
        (rule) => rule.section === "Execution Loop",
      )
      .flatMap((rule) => rule.phrases);
    assert.ok(phrases.includes(installedPath("ui-ux-design.md")));
    assert.ok(phrases.some((phrase) => /before .*web UI/i.test(phrase)));
  });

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
