/**
 * Checks which destinations the setup preview lists and whether it can trust them before offering a write.
 *
 * A linked file must remain blocked even when its destination exactly matches the shipped template.
 * The plans marker row must appear exactly when install will write it, including after a legacy tasks folder is merged.
 *
 * Fixtures use disposable projects; the link case records an explicit capability skip if the host cannot create links.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { symlinkTestOptions } from "../helpers/symlink-capability.js";
import { buildManagedSetupPreview } from "../../src/cli/managed-setup-preview.js";
import { PLAN_MARKER_PATH } from "../../src/cli/managed-setup-write-set.js";
import { getTemplatePath } from "../../src/cli/paths.js";

describe("managed setup target path safety", () => {
  /** This fixture writes a managed symlink whose matching destination bytes must not authorize overwrite. */
  it(
    "treats a managed target symlink as unmanaged instead of hashing its destination",
    symlinkTestOptions(),
    () => {
      const projectPath = mkdtempSync(
        join(tmpdir(), "goat-flow-target-symlink-"),
      );
      const managedDirectory = join(
        projectPath,
        ".goat-flow",
        "logs",
        "quality",
      );
      const managedPath = join(managedDirectory, "README.md");
      try {
        // The symlink points at the real template, proving byte equality cannot hide a non-regular target.
        mkdirSync(managedDirectory, { recursive: true });
        symlinkSync(
          getTemplatePath("workflow/setup/reference/quality-readme.md"),
          managedPath,
        );
        const preview = buildManagedSetupPreview(projectPath, "codex");
        const managedFile = preview.files.find(
          (file) => file.path === ".goat-flow/logs/quality/README.md",
        );
        assert.equal(managedFile?.state, "unmanaged");
        assert.equal(managedFile?.currentStatus, "non-regular");
        assert.match(managedFile?.reason ?? "", /symlink or non-regular/u);
        assert.equal(preview.verdict, "blocked");
      } finally {
        rmSync(projectPath, { recursive: true, force: true });
      }
    },
  );
});

describe("managed setup plan marker preview", () => {
  // Install merges `.goat-flow/tasks/<version>` into plans before it decides on the marker, so the preview must count the merged folders.
  const markerShapes = [
    { legacy: ["1.0.0"], current: [], listed: true },
    { legacy: ["1.0.0"], current: ["1.0.0"], listed: true },
    { legacy: ["1.0.0"], current: ["2.0.0"], listed: false },
  ];

  // Each shape writes its legacy and current plan folders into a fresh project, then reads the dry-run preview rows.
  it("lists the marker exactly when one version folder remains after the tasks folder is merged", () => {
    for (const shape of markerShapes) {
      const projectPath = mkdtempSync(join(tmpdir(), "goat-flow-plan-marker-"));
      try {
        for (const version of shape.legacy)
          mkdirSync(join(projectPath, ".goat-flow", "tasks", version), {
            recursive: true,
          });
        for (const version of shape.current)
          mkdirSync(join(projectPath, ".goat-flow", "plans", version), {
            recursive: true,
          });
        const preview = buildManagedSetupPreview(projectPath, "codex");
        assert.equal(
          preview.files.some((file) => file.path === PLAN_MARKER_PATH),
          shape.listed,
          `tasks ${JSON.stringify(shape.legacy)} with plans ${JSON.stringify(shape.current)}`,
        );
      } finally {
        rmSync(projectPath, { recursive: true, force: true });
      }
    }
  });
});
