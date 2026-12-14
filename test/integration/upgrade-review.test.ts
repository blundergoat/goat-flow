/** Exercise project upgrade decisions that depend on local records, registered hooks and the files present in a checkout. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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
import { tailEvidenceEvents } from "../../src/cli/evidence/envelope.js";
import { reviewedHookConfig } from "../../src/cli/installer/config.js";
import { managedPolicyRuntimeIdentity } from "../../src/cli/server/hook-runtime-proof.js";
import {
  readManagedInstallStateFacade,
  writeManagedInstallStateV2,
} from "../../src/cli/managed-setup-state.js";
import { KNOWN_AGENT_IDS } from "../../src/cli/types.js";
import { applyUpgrade } from "../../src/cli/upgrade-apply.js";
import { reviewUpgrade } from "../../src/cli/upgrade-review.js";
import { parsePolicyChoices } from "../../workflow/hooks/hook-policy-state.cjs";
import {
  makeTempProject,
  runCliInstaller,
  runUpgrade,
  upgradeJson,
} from "./setup-install.helpers.js";
import {
  assertNoEventLogGrowth,
  readEventLogOffsets,
  readRawEventLines,
  sha256File,
} from "./hook-registration-history.helpers.js";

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
    const offsetsBefore = readEventLogOffsets(project);
    applyUpgrade(options, preview.reviewId);
    assertNoEventLogGrowth(project, offsetsBefore, "receipt-only upgrade");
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

  it("lists only the move when current records sit in the legacy folder, then applies it", () => {
    const project = currentClaudeProject();
    renameSync(
      join(project, STATE_DIRECTORY),
      join(project, LEGACY_STATE_DIRECTORY),
    );
    const options = parseCLIArgs(["upgrade", project]);
    const { preview } = reviewUpgrade(options);
    assert.ok(preview.reviewId);
    // The project is current once the records move, so apply installs nothing and the review must not list a file or receipt change.
    assert.deepEqual(preview.changes, []);
    assert.deepEqual(preview.localState, [
      `${LEGACY_STATE_DIRECTORY}/ moves to ${STATE_DIRECTORY}/`,
    ]);
    assert.match(preview.confirmationQuestion ?? "", /^Move only/u);
    const offsetsBefore = readEventLogOffsets(project);
    const applied = applyUpgrade(options, preview.reviewId);
    assertNoEventLogGrowth(project, offsetsBefore, "move-only upgrade");
    assert.deepEqual(applied.completed, []);
    assert.equal(existsSync(join(project, LEGACY_STATE_DIRECTORY)), false);
    assert.equal(reviewUpgrade(options).preview.verdict, "current");
  });

  it("applies a confirmed repair after moving current records out of the legacy folder", () => {
    const project = currentClaudeProject();
    renameSync(
      join(project, STATE_DIRECTORY),
      join(project, LEGACY_STATE_DIRECTORY),
    );
    rmSync(join(project, PLANS_README));
    const options = parseCLIArgs(["upgrade", project]);
    const { preview } = reviewUpgrade(options);
    assert.ok(preview.reviewId);
    // A moved marker keeps its bytes. Listing it as a change made the recheck after the move reject the confirmed review.
    assert.deepEqual(
      preview.changes
        .map((file) => file.path)
        .filter((path) => path.startsWith(STATE_DIRECTORY)),
      [`${STATE_DIRECTORY}/managed.json`],
    );
    const applied = applyUpgrade(options, preview.reviewId);
    assert.deepEqual(applied.completed, ["claude"]);
    assert.equal(existsSync(join(project, LEGACY_STATE_DIRECTORY)), false);
    assert.ok(existsSync(join(project, PLANS_README)));
  });

  it("asks about the move and the receipts when a short receipt sits in the legacy folder, then repairs only the receipt", () => {
    const project = currentClaudeProject();
    const state = readManagedInstallStateFacade(project).state;
    assert.ok(state);
    const receipt = state.receipts[0];
    writeManagedInstallStateV2(project, {
      ...state,
      receipts: [{ ...receipt, files: receipt.files.slice(1) }],
    });
    renameSync(
      join(project, STATE_DIRECTORY),
      join(project, LEGACY_STATE_DIRECTORY),
    );
    const options = parseCLIArgs(["upgrade", project]);
    const { preview } = reviewUpgrade(options);
    assert.ok(preview.reviewId);
    // Apply repairs only the receipt once the folder has moved, so the question must not promise a wider repair.
    assert.match(
      preview.confirmationQuestion ?? "",
      /^Move the legacy state folders and repair only the install receipts for claude/u,
    );
    // Replacing a hook with identical bytes still invalidates local verification.
    const policyIdentity = () =>
      managedPolicyRuntimeIdentity(project, "claude", "deny-dangerous");
    const before = policyIdentity();
    assert.ok(before);
    const applied = applyUpgrade(options, preview.reviewId);
    assert.deepEqual(applied.completed, ["claude"]);
    assert.equal(policyIdentity(), before);
    assert.equal(reviewUpgrade(options).preview.verdict, "current");
  });

  it("keeps hand-formatted provider settings byte-identical while restoring another file", () => {
    const project = currentClaudeProject();
    const path = join(project, ".claude/settings.json");
    const compact = JSON.stringify(JSON.parse(readFileSync(path, "utf8")));
    writeFileSync(path, compact);
    rmSync(join(project, PLANS_README));
    const options = parseCLIArgs(["upgrade", project]);
    const { preview } = reviewUpgrade(options);
    assert.ok(preview.reviewId);
    assert.ok(
      preview.kept.some((file) => file.path === ".claude/settings.json"),
    );
    applyUpgrade(options, preview.reviewId);
    assert.equal(readFileSync(path, "utf8"), compact);
  });

  it("names another agent's broken hook config when it stops the upgrade", () => {
    const project = currentClaudeProject();
    const path = ".codex/hooks.json";
    mkdirSync(join(project, ".codex"), { recursive: true });
    // Invalid JSON that still names a guard script. Codex has no receipt here, so the review cannot attribute the file to an enrolled agent.
    writeFileSync(
      join(project, path),
      '{ "hooks": [ "bash .codex/hooks/deny-dangerous.sh"\n',
    );
    rmSync(join(project, PLANS_README));
    const options = parseCLIArgs(["upgrade", project]);
    const { preview } = reviewUpgrade(options);
    assert.ok(preview.reviewId);
    const reviewId = preview.reviewId;
    assert.throws(
      () => applyUpgrade(options, reviewId),
      /Cannot establish Git protection: \.codex\/hooks\.json is not valid JSON/u,
    );
  });

  // A saved Git choice is left alone. One that was never saved inherits the retired name's choice, as it does from deny-dangerous.
  for (const hasGitChoice of [true, false]) {
    it(`keeps a guard off when the choice was saved under a retired name, Git choice ${hasGitChoice ? "saved on" : "not saved"}`, () => {
      const project = currentClaudeProject();
      const path = join(project, ".goat-flow/config.yaml");
      let saved = readFileSync(path, "utf8").replace(
        /^ {2}deny-dangerous:\n {4}enabled: true\n/mu,
        "  guard-destructive-shell:\n    enabled: false\n",
      );
      // Dropping the Git entry builds the state where install has to choose that switch's first value.
      if (!hasGitChoice)
        saved = saved.replace(
          /^ {2}deny-git-mutations:\n {4}enabled: true\n/mu,
          "",
        );
      assert.match(saved, /guard-destructive-shell/u);
      assert.equal(saved.includes("deny-git-mutations"), hasGitChoice);
      writeFileSync(path, saved);
      const options = parseCLIArgs(["upgrade", project]);
      const { preview } = reviewUpgrade(options);
      assert.ok(preview.reviewId);
      // The Git guard is on until this upgrade saves it off, and the policy files match, so no policy review states the change.
      assert.deepEqual(
        preview.attention
          .filter((item) => item.kind === "guard-loss")
          .map((item) => item.message.split(".")[0]),
        hasGitChoice
          ? []
          : ["deny-git-mutations has no saved choice, so it is on now"],
      );
      assert.equal(
        preview.confirmationQuestion?.includes("updates protections"),
        !hasGitChoice,
      );
      applyUpgrade(options, preview.reviewId);
      // The launchers block every command when two names for one guard disagree, so the added switch must carry the saved choice.
      assert.deepEqual(parsePolicyChoices(readFileSync(path, "utf8")), {
        "deny-dangerous": false,
        "deny-git-mutations": hasGitChoice,
      });
      assert.equal(reviewUpgrade(options).preview.verdict, "current");
    });
  }

  it("turns on every saved name for a guard that a retired script still enforces", () => {
    const hooks = [
      "hooks:",
      "  guard-destructive-shell:",
      "    enabled: false",
      "  deny-dangerous:",
      "    enabled: false",
      "",
    ].join("\n");
    assert.equal(
      parsePolicyChoices(reviewedHookConfig(hooks, ["deny-dangerous"]))[
        "deny-dangerous"
      ],
      true,
    );
  });

  /**
   * Fixture purpose: verify multi-agent reviewed upgrade emits one parent `hook.registration`
   * event covering all enrolled providers with hashed `review_digest`, while preview emits zero.
   *
   * Side effects: creates a temporary project, writes edited `.codex/hooks.json`, installs Claude and Codex, and runs upgrade.
   */
  it("records one parent hook.registration event across agents with hashed review_digest and zero on preview", () => {
    const project = makeTempProject();
    const claudeInstall = runCliInstaller(project, "--agent", "claude");
    assert.equal(
      claudeInstall.status,
      0,
      claudeInstall.stderr || claudeInstall.stdout,
    );
    const codexInstall = runCliInstaller(project, "--agent", "codex");
    assert.equal(
      codexInstall.status,
      0,
      codexInstall.stderr || codexInstall.stdout,
    );

    const claudePath = join(project, ".claude/settings.json");
    const codexPath = join(project, ".codex/hooks.json");
    const codexDoc = JSON.parse(readFileSync(codexPath, "utf8")) as {
      hooks: { PreToolUse: Array<{ hooks?: Array<{ command?: string }> }> };
    };
    // Remove deny-git-mutations from Codex so upgrade repairs Codex registrations while keeping Claude tracked.
    codexDoc.hooks.PreToolUse = codexDoc.hooks.PreToolUse.filter(
      (group) =>
        !(group.hooks ?? []).some((row) =>
          (row.command ?? "").includes("deny-git-mutations"),
        ),
    );
    writeFileSync(codexPath, `${JSON.stringify(codexDoc, null, 2)}\n`);
    const codexBeforeSha = sha256File(codexPath);
    const claudeBeforeSha = sha256File(claudePath);
    const offsetsBeforePreview = readEventLogOffsets(project);
    const regBefore = tailEvidenceEvents(
      project,
      20,
      "hook.registration",
    ).length;

    const options = parseCLIArgs(["upgrade", project]);
    const { preview } = reviewUpgrade(options);
    assert.equal(preview.verdict, "approval-needed");
    assert.ok(preview.reviewId);
    assertNoEventLogGrowth(project, offsetsBeforePreview, "upgrade preview");

    applyUpgrade(options, preview.reviewId, {
      actor: "server",
      entryPoint: "dashboard-upgrade",
    });
    const after = tailEvidenceEvents(project, 20, "hook.registration");
    assert.equal(after.length, regBefore + 1);
    const parent = after.at(-1);
    assert.equal(parent?.actor, "server");
    assert.equal(parent?.producer, "hook-registration");
    assert.equal(parent?.payload?.entry_point, "dashboard-upgrade");
    assert.equal(parent?.payload?.action, "upgrade");
    assert.equal(parent?.payload?.outcome, "changed");
    assert.equal(
      parent?.payload?.review_digest,
      createHash("sha256").update(preview.reviewId).digest("hex"),
    );
    const rawLines = readRawEventLines(project).join("\n");
    assert.ok(
      !rawLines.includes(preview.reviewId),
      "reusable reviewId must never appear in raw event logs",
    );
    const files = parent?.payload?.files as Array<Record<string, unknown>>;
    assert.deepEqual(
      files.map((file) => file.path),
      [".claude/settings.json", ".codex/hooks.json"],
    );
    const claudeRow = files[0];
    const codexRow = files[1];
    assert.equal(claudeRow?.write_status, "not-written");
    assert.equal(claudeRow?.before_sha256, claudeBeforeSha);
    assert.equal(claudeRow?.after_sha256, claudeBeforeSha);
    assert.equal(codexRow?.write_status, "written");
    assert.equal(codexRow?.before_sha256, codexBeforeSha);
    assert.equal(codexRow?.after_sha256, sha256File(codexPath));
    assert.ok(
      (codexRow?.changes as Array<{ hook_id: string; change: string }>).some(
        (change) =>
          change.hook_id === "deny-git-mutations" && change.change === "added",
      ),
    );
  });
});
