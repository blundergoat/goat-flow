/**
 * Shared contract validators for hook-policy guidance and learning-loop retrieval phrases.
 *
 * Extracted from `command-phrases.test.ts` so every test remains registered under its owning
 * suite while keeping individual contract files under the repository size threshold.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Isolate the `**Prevention:**` block under `File-read deny does not bind Bash shell reads of secret files`
 * so active smoke-command requirements are enforced without banning historical Bash evidence in other entries.
 * Invariant: returns empty array only when both installed Node smoke commands appear and no retired Bash fixture path appears in Prevention.
 *
 * @param markdown - raw Markdown content of `deny-secrets.md`
 * @returns validation diagnostics; empty means Prevention meets the current Node smoke contract
 */
export function validateSecretReadPreventionGuidance(
  markdown: string,
): string[] {
  const heading =
    "## Footgun: File-read deny does not bind Bash shell reads of secret files";
  const entryStart = markdown.indexOf(heading);
  if (entryStart === -1) {
    return [`missing heading: ${heading}`];
  }
  const nextEntry = markdown.indexOf("\n## ", entryStart + heading.length);
  const entryBody =
    nextEntry === -1
      ? markdown.slice(entryStart)
      : markdown.slice(entryStart, nextEntry);
  const preventionStart = entryBody.indexOf("**Prevention:**");
  if (preventionStart === -1) {
    return ["missing **Prevention:** section under secret-read footgun"];
  }
  const symptomsStart = entryBody.indexOf("**Symptoms:**", preventionStart);
  const prevention =
    symptomsStart === -1
      ? entryBody.slice(preventionStart)
      : entryBody.slice(preventionStart, symptomsStart);

  const issues: string[] = [];
  if (
    !prevention.includes(
      "node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke",
    )
  ) {
    issues.push(
      "missing installed deny-dangerous Node smoke command in Prevention",
    );
  }
  if (
    !prevention.includes(
      "node .goat-flow/hooks/deny-git-mutations.mjs --self-test=smoke",
    )
  ) {
    issues.push(
      "missing installed deny-git-mutations Node smoke command in Prevention",
    );
  }
  if (prevention.includes("test/fixtures/hooks-bash/")) {
    issues.push(
      "retired test/fixtures/hooks-bash/ command must not appear in Prevention",
    );
  }
  return issues;
}

/**
 * Verify mixed-policy approval paths in a hook-policy playbook without executing Markdown or relying on Git history.
 * Invariant: rejects the retired dashboard-only phrasing and requires Sync consent, ordinary CLI/install refusal,
 * ADR-078 single reviewed `goat-flow upgrade` confirmation, and Cancel/stale review controls.
 *
 * @param markdown - raw Markdown content of `hook-policy-testing.md`
 * @returns validation diagnostics; empty means all required mixed-policy paths are documented
 */
export function validateMixedPolicyApprovalGuidance(
  markdown: string,
): string[] {
  const issues: string[] = [];
  if (
    /Mixed existing\/requested policy choices require explicit dashboard consent/iu.test(
      markdown,
    )
  ) {
    issues.push("retired dashboard-only mixed-policy advice must not appear");
  }
  const heading = "### Test mixed policy choices";
  const sectionStart = markdown.indexOf(heading);
  if (sectionStart === -1) {
    issues.push(`missing ${heading} subsection`);
    return issues;
  }
  const afterHeading = markdown.slice(sectionStart + heading.length);
  const nextHeadingMatch = /\n#{1,3} /u.exec(afterHeading);
  const section =
    nextHeadingMatch === null
      ? markdown.slice(sectionStart)
      : markdown.slice(
          sectionStart,
          sectionStart + heading.length + nextHeadingMatch.index,
        );

  if (
    !/Dashboard Sync or toggles[\s\S]*explicit policy consent[\s\S]*replacement consent separately/iu.test(
      section,
    )
  ) {
    issues.push(
      "missing Sync/toggle explicit policy consent and separate replacement consent",
    );
  }
  if (
    !/Ordinary CLI and direct installation[\s\S]*refuse pending review[\s\S]*force/iu.test(
      section,
    )
  ) {
    issues.push(
      "missing ordinary CLI and direct installation refusal including force",
    );
  }
  if (
    !/Project upgrade[\s\S]*`goat-flow upgrade`[\s\S]*one confirmation[\s\S]*explicit yes/iu.test(
      section,
    )
  ) {
    issues.push(
      "missing single reviewed `goat-flow upgrade` confirmation guidance",
    );
  }
  if (!/Cancel[\s\S]*stale review ID/iu.test(section)) {
    issues.push("missing Cancel and stale review ID controls");
  }
  return issues;
}

/**
 * Assert that `deny-secrets.md` requires installed Node smoke commands in Prevention,
 * preserves historical Bash citations outside Prevention, and rejects retired Bash commands in memory.
 *
 * @param projectRoot - repository root containing `.goat-flow/learning-loop/footguns/deny-secrets.md`
 */
export function assertSecretReadPreventionContract(projectRoot: string): void {
  const denySecretsPath = ".goat-flow/learning-loop/footguns/deny-secrets.md";
  const content = readFileSync(resolve(projectRoot, denySecretsPath), "utf-8");

  assert.deepEqual(
    validateSecretReadPreventionGuidance(content),
    [],
    `${denySecretsPath} Prevention must require both installed Node smoke commands without retired Bash paths`,
  );
  // Historical Bash citations remain preserved in Evidence/Symptoms of other entries.
  assert.ok(
    content.includes("test/fixtures/hooks-bash/"),
    `${denySecretsPath} should preserve historical Bash citations outside the active Prevention steps`,
  );

  // Negative control in memory: replacing both Node smoke command spans with the retired Bash smoke fixture must fail regardless of surrounding prose.
  const regressed = content
    .replace(
      "`node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke`",
      "`bash test/fixtures/hooks-bash/.goat-flow/hooks/deny-dangerous.sh --self-test=smoke`",
    )
    .replace(
      "`node .goat-flow/hooks/deny-git-mutations.mjs --self-test=smoke`",
      "`bash test/fixtures/hooks-bash/.goat-flow/hooks/deny-git-mutations.sh --self-test=smoke`",
    );
  assert.notEqual(
    regressed,
    content,
    "Negative control must mutate the active Prevention line",
  );
  const issues = validateSecretReadPreventionGuidance(regressed);
  assert.ok(
    issues.some((issue) => issue.includes("test/fixtures/hooks-bash/")),
    `Expected retired Bash fixture diagnostic, got: ${issues.join("; ")}`,
  );
  assert.ok(
    issues.some((issue) => issue.includes("deny-dangerous")),
    `Expected missing deny-dangerous Node smoke diagnostic, got: ${issues.join("; ")}`,
  );
  assert.ok(
    issues.some((issue) => issue.includes("deny-git-mutations")),
    `Expected missing deny-git-mutations Node smoke diagnostic, got: ${issues.join("; ")}`,
  );
}

/**
 * Assert that every shipped hook-policy playbook documents mixed-policy approval paths
 * and that restoring the retired dashboard-only sentence fails validation in memory.
 * Invariant: all playbook copies satisfy the mixed-policy contract and the negative control fails deterministically.
 *
 * @param projectRoot - repository root containing the playbook copies
 * @param playbookPaths - project-relative paths to both playbook copies
 */
export function assertMixedPolicyApprovalContract(
  projectRoot: string,
  playbookPaths: readonly string[],
): void {
  for (const relativePath of playbookPaths) {
    const content = readFileSync(resolve(projectRoot, relativePath), "utf-8");
    assert.deepEqual(
      validateMixedPolicyApprovalGuidance(content),
      [],
      `${relativePath} must document Sync consent, ordinary CLI refusal, and reviewed upgrade confirmation`,
    );
  }

  // Negative control in memory: restoring the former dashboard-only sentence without reviewed upgrade guidance must fail.
  const baseline = readFileSync(
    resolve(projectRoot, playbookPaths[0] ?? ""),
    "utf-8",
  );
  const sectionStart = baseline.indexOf("### Test mixed policy choices");
  const boundaryStart = baseline.indexOf("## Boundary", sectionStart);
  assert.ok(sectionStart !== -1 && boundaryStart !== -1);
  const regressed = [
    baseline.slice(0, sectionStart),
    "### Test mixed policy choices\n\n",
    "Mixed existing/requested policy choices require explicit dashboard consent before ownership bytes change; test policy-only review, separate replacement consent, Cancel, stale identities and zero-write CLI/direct-installer refusal.\n\n",
    baseline.slice(boundaryStart),
  ].join("");
  const issues = validateMixedPolicyApprovalGuidance(regressed);
  assert.ok(
    issues.some((issue) => issue.includes("retired dashboard-only")),
    `Expected retired dashboard-only diagnostic, got: ${issues.join("; ")}`,
  );
  assert.ok(
    issues.some((issue) => issue.includes("goat-flow upgrade")),
    `Expected missing reviewed upgrade guidance diagnostic, got: ${issues.join("; ")}`,
  );
  assert.ok(
    issues.some((issue) => issue.includes("stale review ID")),
    `Expected missing stale review ID diagnostic, got: ${issues.join("; ")}`,
  );

  // Sibling subsection control: wording placed under a following ### heading must not satisfy ### Test mixed policy choices.
  const siblingLeaked = [
    baseline.slice(0, sectionStart),
    "### Test mixed policy choices\n\n",
    "Dashboard Sync or toggles require explicit policy consent and replacement consent separately.\n\n",
    "Ordinary CLI and direct installation refuse pending review including force.\n\n",
    "### Sibling mixed-policy note\n\n",
    "Project upgrade via `goat-flow upgrade` uses one confirmation with explicit yes, plus Cancel and stale review ID controls.\n\n",
    baseline.slice(boundaryStart),
  ].join("");
  const siblingIssues = validateMixedPolicyApprovalGuidance(siblingLeaked);
  assert.ok(
    siblingIssues.some((issue) => issue.includes("goat-flow upgrade")),
    `Expected sibling-heading isolation to miss upgrade guidance, got: ${siblingIssues.join("; ")}`,
  );
  assert.ok(
    siblingIssues.some((issue) => issue.includes("stale review ID")),
    `Expected sibling-heading isolation to miss Cancel/stale review ID guidance, got: ${siblingIssues.join("; ")}`,
  );
}

/**
 * Assert that one instruction file keeps the canonical INDEX-first retrieval order.
 *
 * @param projectRoot - repository root containing the instruction file
 * @param relativePath - project-relative path of the agent template to inspect
 */
export function assertIndexFirstRetrievalTemplate(
  projectRoot: string,
  relativePath: string,
): void {
  const content = readFileSync(resolve(projectRoot, relativePath), "utf-8");
  assert.match(content, /Use INDEX-first retrieval/u, relativePath);
  assert.match(
    content,
    /learning-loop\/\{footguns,lessons,patterns\}\/INDEX\.md/u,
    relativePath,
  );
  assert.match(
    content,
    /Open source entries only on candidate hits/u,
    relativePath,
  );
  assert.match(
    content,
    /grep bucket files only after the INDEX pass or on a known retrieval miss/u,
    relativePath,
  );
  assert.doesNotMatch(content, /Use grep-first retrieval/u, relativePath);
}

/**
 * Assert that one instruction file routes browser syntax through the detected playbook branch.
 *
 * @param projectRoot - repository root containing the instruction file
 * @param relativePath - project-relative path of the instruction file to inspect
 */
export function assertBrowserPlaybookRouting(
  projectRoot: string,
  relativePath: string,
): void {
  const content = readFileSync(resolve(projectRoot, relativePath), "utf-8");
  assert.match(
    content,
    /command -v browser-use \|\| command -v browser-use-python/u,
    relativePath,
  );
  assert.match(
    content,
    /`browser-use --help` only if the CLI exists/u,
    relativePath,
  );
  assert.match(
    content,
    /If only the wrapper exists, use the playbook's Python import check/u,
    relativePath,
  );
  assert.match(
    content,
    /\.goat-flow\/skill-docs\/playbooks\/browser-use\.md/u,
    relativePath,
  );
  assert.doesNotMatch(
    content,
    /browser-use open\/state\/screenshot/u,
    relativePath,
  );
}

/**
 * Assert that one instruction file keeps ignored-state search semantics provider-neutral.
 *
 * @param projectRoot - repository root containing the instruction file
 * @param relativePath - project-relative path of the instruction file to inspect
 */
export function assertProviderNeutralIgnoredSearch(
  projectRoot: string,
  relativePath: string,
): void {
  const content = readFileSync(resolve(projectRoot, relativePath), "utf-8");
  assert.match(
    content,
    /\.goat-flow\/learning-loop\/decisions\/INDEX\.md/u,
    relativePath,
  );
  assert.match(
    content,
    /gitignore-aware search tools \(including ripgrep defaults, `git grep`, and harness search shims\) omit ignored local state/u,
    relativePath,
  );
  assert.doesNotMatch(
    content,
    /Claude Code's session grep shim/u,
    relativePath,
  );
}
