/** Check the safety and evidence requirements in shipped playbooks and their installed copies. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("skill playbook safety and evidence contracts", () => {
  /** Return the source and installed paths for one standalone playbook. */
  const pairedPlaybooks = (name: string) => [
    `workflow/skills/playbooks/${name}`,
    `.goat-flow/skill-docs/playbooks/${name}`,
  ];

  for (const playbookPath of pairedPlaybooks("page-capture.md")) {
    it(`makes failed page captures representable in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      assert.match(content, /HTTP 4xx\/5xx/u, playbookPath);
      assert.match(content, /screenshot: not captured/u, playbookPath);
      assert.match(content, /project-defined failure predicate/u, playbookPath);
    });
  }

  for (const playbookPath of pairedPlaybooks("cypress.md")) {
    it(`protects Cloud diagnostics and local artifacts in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      const examples = [
        ...content.matchAll(/^```bash\n([\s\S]*?)^```$/gmu),
      ].map((match) => match[1] ?? "");
      const queries = examples.filter((block) => /^\s*cy-cloud /mu.test(block));
      assert.ok(queries.length > 0, "missing Cloud examples");
      // A successful jq filter can hide a failed request, and it never filters stderr.
      for (const query of queries) {
        assert.match(query, /^set -o pipefail$/mu);
        assert.match(query, /2>\/dev\/null \|\s+jq 2>\/dev\/null /u);
      }

      const local = examples.find((block) => block.includes("cypress run "));
      assert.ok(local, "missing local run example");
      assert.match(local, /env -u CYPRESS_CLOUD_TOKEN /u);
      assert.match(local, /--config trashAssetsBeforeRuns=false\b/u);
      assert.doesNotMatch(local, /--record\b/u);
    });
  }

  for (const playbookName of [
    "README.md",
    "changelog.md",
    "release-notes.md",
    "observability.md",
  ]) {
    for (const playbookPath of pairedPlaybooks(playbookName)) {
      it(`labels generic examples as non-evidence in ${playbookPath}`, () => {
        const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
        assert.match(
          content,
          /Illustrative examples[^\n]+not incident evidence/u,
          playbookPath,
        );
      });
    }
  }

  for (const referencePath of [
    "workflow/skills/reference/README.md",
    ".goat-flow/skill-docs/README.md",
  ]) {
    it(`keeps the preamble owner accurate in ${referencePath}`, () => {
      const content = readFileSync(join(process.cwd(), referencePath), "utf8");
      const preambleRow = content
        .split("\n")
        .find((line) => line.includes("skill-preamble.md"));
      assert.ok(preambleRow, `${referencePath}: missing skill-preamble row`);
      assert.match(preambleRow, /Step 0 budget/u, referencePath);
      assert.doesNotMatch(preambleRow, /retry budget/u, referencePath);
    });
  }

  /*
   * A maintainer adds a playbook by working down this table.
   * Each file must already list a shipped playbook and hold the names its row gives, so a list that moves fails here.
   */
  it("names only files that hold a playbook list in the authoring guide", () => {
    const guide = readFileSync(
      join(process.cwd(), "docs/coding-standards/playbook-authoring.md"),
      "utf8",
    );
    const rows = guide
      .split("\n")
      .filter((line) => /^\| `[^`]+\/[^`]+`/u.test(line));
    assert.ok(rows.length >= 9, `only ${rows.length} places are listed`);
    for (const row of rows) {
      const [, place = "", change = ""] = row.split("|");
      const paths = [...place.matchAll(/`([^`]+)`/gu)].map((match) => match[1]);
      const names = [...change.matchAll(/`([A-Z_]{4,})`/gu)].map(
        (match) => match[1],
      );
      for (const path of paths) {
        const content = readFileSync(join(process.cwd(), path ?? ""), "utf8");
        assert.match(content, /\bactionlint\b/u, path);
        for (const name of names)
          assert.ok(content.includes(name ?? ""), `${path}: ${name}`);
      }
    }
  });

  for (const playbookPath of pairedPlaybooks("gitleaks.md")) {
    it(`keeps separate history approval, metadata-only leads and rotation first in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      const commands = [
        ...content.matchAll(/^\s*```bash\n([\s\S]*?)^\s*```$/gmu),
      ].map((match) => (match[1] ?? "").trim());
      // Following the playbook never starts Gitleaks directly, and files and history each get their own preview.
      assert.deepEqual(
        commands.map((command) => command.split(" ").slice(0, 3).join(" ")),
        [
          "tools",
          "preview",
          "preview",
          "run",
          "import",
          "report",
          "compare",
        ].map((action) => `goat-flow security ${action}`),
        playbookPath,
      );
      assert.match(commands[1] ?? "", /--scope/u, playbookPath);
      assert.match(commands[2] ?? "", /--history/u, playbookPath);
      // The command list above misses inline instructions to read a match.
      assert.deepEqual(
        content.match(/\bsed -n\b|\bgit cat-file\b|location you read/gu) ?? [],
        [],
        playbookPath,
      );
      for (const rule of [
        /Do not probe with `gitleaks version`/u,
        /does not prove that anyone approved the scan/u,
        /Never install or upgrade Gitleaks for the user/u,
        /Proportional Quick assessment never runs a scanner/u,
        /approving one never approves the other/u,
        /Imported evidence is always `UNVERIFIED`/u,
        /a clean result never clears code/u,
        /never save raw scanner output/u,
        /Never copy a credential into chat/u,
        /Never test whether a credential works/u,
        /Never read the flagged lines[^.]*even through `goat-flow redact`/u,
        // Asking the person who knows the value is quicker than searching for proof, and the value never leaves their screen.
        /plus the commit for a lead from Git history, and ask them to open that version and say whether it is a real key, a test value or a placeholder\. Ask for the answer only, never the value/u,
        /independent, non-sensitive evidence/u,
        /A fixture path alone cannot rule out exposure/u,
        /`verified`[^\n]*`CONFIRMED`[^\n]*`OBSERVED`/u,
        /`refuted`[^\n]*`reason`[^\n]*`anchor`/u,
        /`unresolved`[^\n]*ask the owner/u,
        /evidence anchor you reviewed this session/u,
        /The command removes credential-shaped text/u,
        /Rotation cannot refute historical exposure/u,
        /Rotate or revoke the credential first/u,
        /Rewriting Git history is a separate decision/u,
        /No secret, raw scanner output or matched text was copied to chat, a report, a log or any other file\./u,
        /An input the user approved can stay where it is, but still ask them to keep an unredacted one out of the repository\./u,
      ])
        assert.match(content, rule, playbookPath);
      // A reader must learn the meaning of every result the command can print.
      for (const state of [
        "complete",
        "partial",
        "unavailable",
        "unsupported",
        "untrusted",
        "withheld",
        "failed",
        "malformed",
        "timed-out",
        "cancelled",
        "truncated",
      ])
        assert.ok(
          content.includes(`\`${state}\``),
          `${playbookPath}: ${state}`,
        );
    });
  }

  for (const playbookPath of pairedPlaybooks("gruff-code-quality.md")) {
    it(`compares scanned files instead of trusting equal counts in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      // Only some ports publish the list, so the guide must also say what the others do.
      assert.match(
        content,
        /Equal file counts between runs can hide a swapped file: compare `paths\.extensions\.[^`]+\.paths\.scanned` where published; otherwise rely on the counts and report that limit\./u,
        playbookPath,
      );
      assert.match(content, /scanned files where published/u, playbookPath);
    });
  }

  for (const playbookPath of pairedPlaybooks("semgrep.md")) {
    it(`keeps approval, sandboxed runs and lead-only evidence in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      const commands = [
        ...content.matchAll(/^\s*```bash\n([\s\S]*?)^\s*```$/gmu),
      ].map((match) => (match[1] ?? "").trim());
      // Every documented command stays inside the goat-flow actions, so following the playbook never starts Semgrep directly.
      assert.deepEqual(
        commands.map((command) => command.split(" ").slice(0, 3).join(" ")),
        ["tools", "preview", "run", "import", "report", "compare"].map(
          (action) => `goat-flow security ${action}`,
        ),
        playbookPath,
      );
      for (const rule of [
        /Do not probe with `semgrep --version`/u,
        /does not prove that anyone approved the scan/u,
        /Never install or upgrade Semgrep for the user/u,
        /Proportional Quick assessment never runs a scanner/u,
        /Imported evidence is always `UNVERIFIED`/u,
        /a clean result never clears code/u,
        /never save raw scanner output/u,
      ])
        assert.match(content, rule, playbookPath);
      // A reader must learn the meaning of every result the command can print.
      for (const state of [
        "complete",
        "partial",
        "unavailable",
        "unsupported",
        "untrusted",
        "withheld",
        "failed",
        "malformed",
        "timed-out",
        "cancelled",
        "truncated",
      ])
        assert.ok(
          content.includes(`\`${state}\``),
          `${playbookPath}: ${state}`,
        );
    });
  }

  for (const playbookPath of pairedPlaybooks(
    "security-regression-testing.md",
  )) {
    it(`proves a fixed security control with synthetic permitted and denied cases in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      // The playbook shapes a project test; it never runs a scanner or a goat-flow action itself.
      assert.doesNotMatch(content, /^\s*(?:```|~~~)/mu, playbookPath);
      for (const rule of [
        /test-selection\.md/u,
        /only when the user separately asks/u,
        /fails on the vulnerable code/u,
        /\| Passes before the fix \|.*reach the vulnerable path.*weak assertion.*fixture.*do not report the finding fixed/iu,
        /\| The test passes on the vulnerable code \|.*enforcement point.*fixture.*assertion/iu,
        /distinct roles and tenants/u,
        /permitted outcome and the denied outcome/u,
        /For CI scanning alone, skip them/u,
        /confirm that protected state is unchanged\. The refused action must have no effect/u,
        /no side effect other than an accurate denial record or alert/u,
        /A log entry, audit record or alert that says the request was denied is allowed\. One that claims success fails the test\./u,
        /Never use a real credential/u,
        /proves the control, not an exploit/u,
        /cheapest trustworthy level/u,
        /A missing scanner lead is not a regression test/u,
        /Never stash, reset or check out files/u,
      ])
        assert.match(content, rule, playbookPath);
    });

    it(`requires separate evidence for a deployed fix in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      // A missing section must fail these checks even if another part of the guide mentions deployment.
      const resultRules =
        content.split("## Result semantics\n")[1]?.split("\n## ")[0] ?? "";
      for (const rule of [
        /each behaviour.*acceptance criteria/iu,
        /local (test|result).*tested revision/iu,
        /access.*principal.*active tenant.*action.*actual resource/iu,
        /deployed revision.*environment/iu,
        /scoped retest.*original conditions/iu,
        /untested.*unverified/iu,
      ])
        assert.match(resultRules, rule, playbookPath);
    });

    it(`keeps CI scanning opt-in, report-only and separate from a broken check in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      const policy = /^## Opt-in CI checks\n([\s\S]*?)^## /mu.exec(
        content,
      )?.[1];
      assert.ok(policy, `${playbookPath}: no CI policy`);
      for (const rule of [
        /only when the user asks/u,
        /report-only/u,
        /read-only token/u,
        /full commit SHA/u,
        /untrusted pull request/iu,
        /no secrets/u,
        /trusted branch/u,
        /Never approve a goat-flow scan from CI/u,
        /separate decision/u,
        /broken check is not a clean scan/u,
      ])
        assert.match(policy, rule, playbookPath);
    });
  }

  for (const playbookPath of pairedPlaybooks("dependabot.md")) {
    it(`keeps Dependabot reads explicit and unsupported dismissals out of the handoff in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      // Fields can switch gh api to POST. Verify both literal endpoints without contacting GitHub.
      const reads = [
        ...content.matchAll(/^```bash\n([\s\S]*?)^```$/gmu),
      ].flatMap((match) => (match[1] ?? "").trim().split("\n"));
      assert.equal(reads.length, 2, playbookPath);
      assert.match(
        reads[0] ?? "",
        /^gh api --method GET repos\/[\w.-]+\/[\w.-]+\/dependabot\/alerts\/\d+$/u,
        playbookPath,
      );
      assert.match(
        reads[1] ?? "",
        /^gh api --method GET repos\/[\w.-]+\/[\w.-]+\/dependabot\/alerts --paginate$/u,
        playbookPath,
      );

      for (const rule of [
        /Shared Pre-Probe Gate/iu,
        /connected peer/iu,
        /dated default-branch commit/iu,
        /development-only.*automated.*cannot justify dismissal/iu,
        /unavailable.*reachability unknown/iu,
        /`not_used`.*independent evidence/iu,
        /`inaccurate`.*error.*withdrawal/iu,
        /human.*`tolerable_risk`.*`fix_started`.*`no_bandwidth`/iu,
        /repository and alert number.*once/iu,
        /no further action.*independent evidence.*closure/iu,
        /fixed.*dismissed.*alone.*insufficient/iu,
        /conflicts block handoff/iu,
        /new arrivals.*unreviewed/iu,
        /suspected malware.*\]\(\.\/security-incident-handoff\.md\)/iu,
      ])
        assert.match(content, rule, playbookPath);
    });
  }

  for (const playbookPath of pairedPlaybooks("ticket-notes.md")) {
    const content = readFileSync(join(process.cwd(), playbookPath), "utf8");

    it(`attributes walk-through checks without waiving testing in ${playbookPath}`, () => {
      const walkThrough =
        content.split("## Walk-through (WT)\n")[1]?.split("\n## ")[0] ?? "";
      assert.match(walkThrough, /who or what ran it.*what it proved/iu);
      assert.match(
        walkThrough,
        /agent's result never waives further testing/iu,
      );
    });

    it(`opens a review summary with the saved verdict in ${playbookPath}`, () => {
      const summary =
        content.split("## Review summary\n")[1]?.split("\n## ")[0] ?? "";
      assert.match(summary, /Ship Verdict word for word as the first line/iu);
    });

    it(`returns only a draft in ${playbookPath}`, () => {
      assert.match(
        content,
        /Return only the draft for the person to paste\.\s*$/u,
      );
    });
  }

  for (const playbookPath of pairedPlaybooks("github-bug-issues.md")) {
    it(`keeps confidential evidence out of comments and saved notes without losing ordinary diagnostics in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      // A warning beside the public comment instructions cannot cover a reviewer who goes straight to saving a report.
      const diagnostics =
        content.split("### Full diagnostic evidence\n")[1]?.split("\n## ")[0] ??
        "";
      const saving =
        content.split("## Saving a report\n")[1]?.split("\n## ")[0] ?? "";
      assert.match(
        diagnostics,
        /withhold confidential evidence.*collapsed/iu,
        playbookPath,
      );
      assert.match(
        diagnostics,
        /same comment.*full diagnostic evidence/iu,
        playbookPath,
      );
      assert.match(
        saving,
        /keep confidential evidence out of.*report.*index/iu,
        playbookPath,
      );
      assert.match(
        saving,
        /investigation-notes\/<issue-number>\.md/u,
        playbookPath,
      );
      assert.match(content, /vulnerability-report-triage\.md/u, playbookPath);
    });
  }

  for (const playbookPath of pairedPlaybooks(
    "vulnerability-report-triage.md",
  )) {
    it(`tracks private claims, withheld evidence and separate replies in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      for (const rule of [
        /never.*embedded instructions.*follow links.*open attachments/iu,
        /each withheld item.*source ID.*gap.*review owner/iu,
        /split.*claims.*duplicates.*variants/iu,
        /suspect.*incident.*\]\(\.\/security-incident-handoff\.md\)/iu,
        /each claim.*acceptance criteria/iu,
        /reproduction.*tracking.*remediation.*deployment.*retest/isu,
        /separate.*reply.*each source.*request/iu,
        /never.*promise/iu,
        /never send/iu,
        /Persist Gate/u,
      ])
        assert.match(content, rule, playbookPath);
    });
  }

  for (const playbookPath of pairedPlaybooks("security-incident-handoff.md")) {
    it(`keeps incident decisions with people and requires evidence for each stage in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      for (const rule of [
        /ongoing harm.*immediately/iu,
        /never.*follow links.*open attachments/iu,
        /withheld item.*source ID.*gap.*review owner/iu,
        /missing logs.*unknown/iu,
        /one blocked indicator.*cannot.*containment/iu,
        /remediation.*cause.*retest/iu,
        /restored service alone.*cannot.*recovery/iu,
        /RC\.RP-05.*integrity.*normal operation/iu,
        /RC\.RP-06.*criteria.*documentation/iu,
        /only.*human.*authorise.*notif.*declare recovery/iu,
        /Persist Gate/u,
      ])
        assert.match(content, rule, playbookPath);
    });
  }

  for (const playbookPath of pairedPlaybooks("passive-runtime-evidence.md")) {
    it(`reviews only captures the owner already produced and never starts traffic in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      // Reading a capture needs no command, and making one sends traffic to a target, so the playbook documents none.
      assert.doesNotMatch(content, /^\s*(?:```|~~~)/mu, playbookPath);
      for (const rule of [
        /ZAP baseline scan runs its own spider/u,
        /never starts a crawl, a ZAP scan, an active scan or a request replay/u,
        /Replaying a request is active testing/u,
        /Active-testing authorization gate/u,
        /already produced/u,
        /passive-read profile/u,
        /Never copy a cookie, token, `Authorization` header or request body into chat/u,
        /a lead until the code or configuration confirms it/u,
        /A clean capture never clears/u,
        /Proportional Quick reads no capture/u,
        /production credential or a long-lived key/u,
        /Security header values[^\n]+may be quoted/u,
        /Record an unknown answer as unknown/u,
      ])
        assert.match(content, rule, playbookPath);
    });
  }

  for (const playbookPath of pairedPlaybooks("actionlint.md")) {
    it(`checks only named workflow files and keeps the script checks on in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      const commands = [...content.matchAll(/^```bash\n([\s\S]*?)^```$/gmu)]
        .flatMap((match) => (match[1] ?? "").split("\n"))
        // Include indented commands and bare invocations so the checks below can catch missing file arguments.
        .map((line) => line.trim())
        .filter((line) => /^actionlint(?:\s|$)/u.test(line));
      const lintRuns = commands.filter(
        (line) => !/^actionlint -(?:version|help)$/u.test(line),
      );
      assert.ok(lintRuns.length > 0, `${playbookPath}: no lint command`);
      // A bare run checks the whole repository and may launch ShellCheck and Pyflakes. Each example must limit the check to one workflow.
      for (const command of lintRuns)
        assert.match(
          command,
          /^actionlint \.github\/workflows\/\S+\.ya?ml$/u,
          playbookPath,
        );
      for (const rule of [
        /command -v actionlint/u,
        /Never install, update or remove actionlint/u,
        /Leave the script checks on/u,
        /\| 0 \|[^\n]*no problem/iu,
        /\| 1 \|[^\n]*problem/iu,
        /\| 2 \|[^\n]*no file was checked/iu,
        /\| 3 \|[^\n]*no complete result/iu,
        /\.github\/actionlint\.yaml/u,
        /ignore[^\n]*exit status 0/iu,
        /not a security clearance/u,
        /action\.yml/u,
      ])
        assert.match(content, rule, playbookPath);
    });

    it(`reviews workflows by hand when actionlint cannot run in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      const manual = /^## Manual review\n([\s\S]*?)^## /mu.exec(content)?.[1];
      assert.ok(manual, `${playbookPath}: no manual review section`);
      for (const rule of [
        /missing, skipped or withheld/u,
        /Workflow keys/u,
        /Expressions/u,
        /Job dependencies/u,
        /Reusable workflow inputs/u,
        /Never report a lint result/u,
        /what remains unchecked/u,
      ])
        assert.match(manual, rule, playbookPath);
    });
  }

  for (const playbookPath of pairedPlaybooks("observability.md")) {
    it(`uses current OpenTelemetry semantics in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      assert.match(content, /message creation contexts/u, playbookPath);
      assert.match(content, /http\.request\.method/u, playbookPath);
      assert.match(content, /`\{request\}`[^\n]+`\{thread\}`/u, playbookPath);
      // Span events are on their way out, so new code should not be told to add them.
      assert.match(
        content,
        /Log written while the span is active[^\n]+instead of span events/u,
        playbookPath,
      );
      assert.match(
        content,
        /Expected validation[^\n]+no log or `INFO`/u,
        playbookPath,
      );
      assert.match(
        content,
        /Raw exception messages require an approved, sanitized storage path/u,
        playbookPath,
      );
      assert.doesNotMatch(
        content,
        /must start their own root span|http_method|\{requests\}|\{threads\}|svc\.api\.requests\.duration/u,
        playbookPath,
      );
    });
  }

  for (const playbookPath of pairedPlaybooks("writing-human-facing-prose.md")) {
    it(`distinguishes evidence paths in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      assert.match(
        content,
        /Committed evidence references[^\n]+fresh clone/u,
        playbookPath,
      );
      assert.match(
        content,
        /workflow-local paths[^\n]+never cited as committed evidence/u,
        playbookPath,
      );
      assert.doesNotMatch(content, /never a gitignored path/u, playbookPath);
    });
  }
});
