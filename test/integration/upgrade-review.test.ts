/** Exercise project upgrade decisions that depend on local records, registered hooks and the files present in a checkout. */
import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parseCLIArgs } from "../../src/cli/cli-parser.js";
import { managedPolicyRuntimeIdentity } from "../../src/cli/server/hook-runtime-proof.js";
import {
  readManagedInstallStateFacade,
  writeManagedInstallStateV2,
} from "../../src/cli/managed-setup-state.js";
import { KNOWN_AGENT_IDS } from "../../src/cli/types.js";
import { applyUpgrade } from "../../src/cli/upgrade-apply.js";
import { reviewUpgrade } from "../../src/cli/upgrade-review.js";
import {
  makeTempProject,
  runCliInstaller,
  runUpgrade,
  upgradeJson,
} from "./setup-install.helpers.js";

const STATE_DIRECTORY = ".goat-flow/state/install";
const LEGACY_STATE_DIRECTORY = ".goat-flow/install-state";
const RETIRED_GUARD = ".goat-flow/hooks/deny-dangerous.sh";
const PLANS_README = ".goat-flow/plans/README.md";

let seed: string | undefined;

/** Install Claude once and copy its files and receipt into a fresh temporary project for each review. */
function currentClaudeProject(): string {
  if (!seed) {
    seed = makeTempProject();
    const install = runCliInstaller(seed, "--agent", "claude");
    assert.equal(install.status, 0, install.stderr || install.stdout);
  }
  const project = makeTempProject();
  cpSync(seed, project, { recursive: true });
  return project;
}

describe("project upgrade review", () => {
  it("repairs a receipt missing one managed file even when all files are current", () => {
    const project = currentClaudeProject();
    const state = readManagedInstallStateFacade(project).state;
    assert.ok(state);
    const receipt = state.receipts[0];
    assert.ok(receipt.files.length > 1);
    const [omitted, ...files] = receipt.files;
    writeManagedInstallStateV2(project, {
      ...state,
      receipts: [{ ...receipt, files }],
    });
    const options = parseCLIArgs(["upgrade", project]);
    const { preview } = reviewUpgrade(options);
    assert.equal(preview.verdict, "approval-needed");
    assert.match(
      preview.confirmationQuestion ?? "",
      /repair .*install receipts.*claude/iu,
    );
    assert.ok(preview.confirmationQuestion?.includes(preview.targetVersion));
    assert.doesNotMatch(preview.confirmationQuestion, /from .* to /u);
    assert.ok(preview.reviewId);
    // Replacing a hook with identical bytes still invalidates local verification.
    const policyIdentity = () =>
      managedPolicyRuntimeIdentity(project, "claude", "deny-dangerous");
    const before = policyIdentity();
    assert.ok(before);
    applyUpgrade(options, preview.reviewId);
    assert.equal(policyIdentity(), before);
    assert.ok(
      readManagedInstallStateFacade(project).state?.receipts[0].files.some(
        (file) => file.path === omitted.path,
      ),
    );
    assert.equal(reviewUpgrade(options).preview.verdict, "current");
  });

  // A 1.20.0 project already holds current cutover markers, so the review must not count them as changes.
  // Writes temporary projects and applies one upgrade to check that apply leaves those markers byte-identical.
  it("lists a cutover marker as a change only when apply would rewrite its bytes", () => {
    /** Copy the installed project and save an older version so the upgrade has work to review. Writes a temporary project and its config. */
    const olderProject = () => {
      const project = currentClaudeProject();
      const config = join(project, ".goat-flow/config.yaml");
      writeFileSync(
        config,
        readFileSync(config, "utf8").replace(
          /^version: "[^"]+"/mu,
          'version: "1.20.0"',
        ),
      );
      return project;
    };
    const markers = KNOWN_AGENT_IDS.map(
      (agent) => `${STATE_DIRECTORY}/${agent}.json`,
    );
    const project = olderProject();
    const before = markers.map((path) => readFileSync(join(project, path)));
    const options = parseCLIArgs(["upgrade", project]);
    const { preview } = reviewUpgrade(options);
    assert.ok(preview.reviewId);
    assert.deepEqual(
      preview.changes.filter((file) => markers.includes(file.path)),
      [],
    );
    assert.deepEqual(
      preview.kept
        .filter((file) => markers.includes(file.path))
        .map((file) => file.path)
        .sort(),
      [...markers].sort(),
    );
    applyUpgrade(options, preview.reviewId);
    assert.deepEqual(
      markers.map((path) => readFileSync(join(project, path))),
      before,
    );
    assert.equal(reviewUpgrade(options).preview.verdict, "current");
    // A marker apply must rewrite stays in the change list.
    const damaged = olderProject();
    const marker = join(damaged, markers[0] ?? "");
    writeFileSync(marker, readFileSync(marker, "utf8").trimEnd());
    const review = reviewUpgrade(parseCLIArgs(["upgrade", damaged])).preview;
    assert.ok(review.changes.some((file) => file.path === markers[0]));
  });

  it("distinguishes a missing official file from a local edit and restores it on approval", () => {
    const project = currentClaudeProject();
    const configPath = ".goat-flow/config.yaml";
    const config = join(project, configPath);
    const saved = readFileSync(config, "utf8").replace(
      /^version: "([^"]+)"/mu,
      "version: '$1'",
    );
    assert.match(saved, /^version: '/mu);
    writeFileSync(config, saved);
    const path = join(project, PLANS_README);
    const original = readFileSync(path);
    rmSync(path);
    const { preview } = upgradeJson(project);
    assert.ok(preview.reviewId);
    assert.match(
      preview.confirmationQuestion ?? "",
      /restores 1 missing official file/u,
    );
    assert.doesNotMatch(preview.confirmationQuestion ?? "", /locally edited/u);
    assert.doesNotMatch(
      preview.confirmationQuestion ?? "",
      /install receipts/u,
    );
    assert.ok(preview.kept.some((file) => file.path === configPath));
    assert.match(
      preview.changes.find((file) => file.path === PLANS_README)?.reason ?? "",
      /restor/iu,
    );
    const applied = runUpgrade(
      project,
      "json",
      "--confirm-upgrade",
      preview.reviewId,
    );
    assert.equal(applied.status, 0, applied.stderr || applied.stdout);
    assert.deepEqual(readFileSync(path), original);
    assert.equal(readFileSync(config, "utf8"), saved);
  });

  for (const mixed of [false, true]) {
    it(`leaves plan selection alone when repairing a project with ${mixed ? "legacy and current plans" : "only legacy tasks"}`, () => {
      const project = currentClaudeProject();
      const legacy = join(project, ".goat-flow/tasks/1.0.0");
      mkdirSync(legacy, { recursive: true });
      if (mixed) mkdirSync(join(project, ".goat-flow/plans/2.0.0"));
      rmSync(join(project, PLANS_README));
      const marker = ".goat-flow/plans/.active";
      const options = parseCLIArgs(["upgrade", project]);
      const review = reviewUpgrade(options);
      assert.ok(review.preview.reviewId);
      assert.equal(review.paths.includes(marker), false);
      applyUpgrade(options, review.preview.reviewId);
      assert.equal(existsSync(join(project, marker)), false);
      assert.ok(existsSync(legacy));
      assert.equal(reviewUpgrade(options).preview.verdict, "current");
    });
  }

  it("blocks an unclaimable retired path before offering to move legacy records", () => {
    const project = currentClaudeProject();
    renameSync(
      join(project, STATE_DIRECTORY),
      join(project, LEGACY_STATE_DIRECTORY),
    );
    mkdirSync(join(project, RETIRED_GUARD));
    const legacy = join(project, LEGACY_STATE_DIRECTORY, "managed.json");
    const before = readFileSync(legacy);
    const { preview } = reviewUpgrade(parseCLIArgs(["upgrade", project]));
    assert.equal(preview.verdict, "blocked");
    assert.equal(preview.reviewId, null);
    assert.ok(
      preview.attention.some(
        (item) => item.kind === "blocker" && item.path === RETIRED_GUARD,
      ),
    );
    assert.deepEqual(readFileSync(legacy), before);
    assert.equal(existsSync(join(project, STATE_DIRECTORY)), false);
  });

  it("ignores retired script names in permissions when no provider is registered", () => {
    const project = currentClaudeProject();
    rmSync(join(project, STATE_DIRECTORY), { recursive: true });
    writeFileSync(
      join(project, ".claude/settings.json"),
      JSON.stringify({ permissions: { deny: ["Read(**/guard-common.sh)"] } }),
    );
    const { preview } = reviewUpgrade(parseCLIArgs(["upgrade", project]));
    assert.deepEqual(preview.agents, []);
    assert.equal(preview.verdict, "blocked");
  });

  it("keeps a restored Claude rule after a fresh clone loses local receipts", () => {
    const project = currentClaudeProject();
    rmSync(join(project, STATE_DIRECTORY), { recursive: true });
    const deny = "Bash(*sudo *)";
    const path = join(project, ".claude/settings.json");
    const settings = JSON.parse(readFileSync(path, "utf8"));
    settings.permissions.deny.push(deny);
    writeFileSync(path, JSON.stringify(settings));
    const { preview } = reviewUpgrade(parseCLIArgs(["upgrade", project]));
    assert.ok(preview.reviewId);
    assert.ok(!preview.attention.some((item) => item.message.includes(deny)));
    applyUpgrade(parseCLIArgs(["upgrade", project]), preview.reviewId);
    assert.ok(
      JSON.parse(readFileSync(path, "utf8")).permissions.deny.includes(deny),
    );
  });
});
