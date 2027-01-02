---
category: skills
last_reviewed: 2027-01-02
---

## Footgun: Skill parity edits can miss `.github/skills/` and fail repo-level drift checks

**Status:** active | **Created:** 2026-04-21 | **Evidence:** ACTUAL_MEASURED
**Incident count:** 2 | **Latest occurrence:** 2026-10-09

**Prevention:** When editing `workflow/skills/*/SKILL.md`, update every installed mirror in `.claude/skills/`, `.agents/skills/`, and `.github/skills/` in the same change, deriving the roots from `workflow/manifest.json` or `getInstalledSkillRoots()` rather than memory. Re-run `test/integration/audit-drift.test.ts` or `goat-flow audit --check-drift` so a missed mirror fails immediately.

**Symptoms:** A skill edit looks complete because `workflow/skills/`, `.agents/skills/`, and `.claude/skills/` match, but `test/integration/audit-drift.test.ts` fails on the repo root because `.github/skills/` still differs.

**Why it happens:** The installed surface is broader than the two mirrors most edits cover. `workflow/manifest.json` (search: `"skills_dir": ".github/skills/"`) declares the GitHub agent root, `src/cli/manifest/manifest.ts` (search: `getInstalledSkillRoots`) exposes it to the drift fixture, and `scripts/check-path-integrity.sh` (search: `skill_dirs=".claude/skills .agents/skills .github/skills"`) treats it as a first-class mirror, so a hand-written file list that omits it is incomplete.

**Evidence:** `test/integration/audit-drift-checkdrift-this-repo.test.ts` (search: `goat-flow root should be drift-clean`) failed on 2026-04-21 with `goat-review: template (workflow/skills/goat-review/SKILL.md) and installed copy (.github/skills/goat-review/SKILL.md) differ`. `test/contract/skill-hardening-contracts.test.ts` (search: `functional skills stay within the 2500-word cap in canonical guidance`) pins the canonical skill budget; `scripts/preflight-checks.sh` (search: `Skill SKILL.md Parity`) checks installed-copy equality.

**Recurrence 2026-10-09:** The handed-off write list covered the canonical skill/reference and `.agents` copies but omitted the installed Claude and GitHub copies. Intake found the missing four paths before synchronising them. Enumerate mirror roots before freezing the write list, even when a milestone already names installed copies. `scripts/preflight-checks.sh` (search: `Skill SKILL.md Parity`; `manifest_eval skill-roots`) compares every manifest-listed skill and reference in each installed root. The application trial receipt is local continuity, not committed evidence.

## Footgun: Shared reference edits can split workflow templates from installed runtime copies

**Status:** active | **Created:** 2026-04-25 | **Evidence:** ACTUAL_MEASURED

**Prevention:** When changing `skill-preamble.md`, `skill-conventions.md`, or topical files under `workflow/skills/reference/`, edit the workflow template and installed copy together; when changing playbooks under `workflow/skills/playbooks/`, update the matching `.goat-flow/skill-docs/playbooks/` surface too. Exception: the `skill-quality-testing` methodology starts at `workflow/skills/playbooks/skill-quality-testing.md` plus its topical files and installs to `.goat-flow/skill-docs/skill-quality-testing/README.md` plus the installed topical files. Re-run `bash scripts/preflight-checks.sh`, or at minimum `node --import tsx src/cli/cli.ts audit . --check-drift --format json`, before treating the change as complete.

**Symptoms:** An edit to shared skill guidance looks correct in the loaded runtime copy but leaves the workflow template behind, so projects installed from that template miss the rule and preflight or drift tests fail.

**Why it happens:** Shared reference files have two live surfaces, `workflow/skills/reference/` as the install source and `.goat-flow/skill-docs/` as the runtime copy this repo's agents load, and agents naturally edit the file they just read.

**Evidence:** `.goat-flow/skill-docs/skill-preamble.md` (search: `Routing rule`) is the runtime rule that triggered the drift; `workflow/skills/reference/skill-preamble.md` (search: `Learning-Loop Retrieval`) is its template source; `scripts/preflight-checks.sh` (search: `Skill Docs Sync`) fails when they differ; `src/cli/audit/check-artifact-integrity.ts` (search: `SHARED_ARTIFACT_MIRRORS`) owns the mirror registry the audit path uses.

## Footgun: Skill reference-pack merges can leave stale installed files behind

**Status:** active | **Created:** 2026-05-21 | **Evidence:** ACTUAL_MEASURED

**Prevention:** After any per-skill reference merge, rename, or deletion, update `workflow/manifest.json` `skills.references`, run an installer round-trip that starts with a stale reference file, and run `node --import tsx src/cli/cli.ts audit <target> --agent <id>` against a target holding the stale file to prove audit fails before reinstall and passes after. A reviewed `goat-flow upgrade` skips this cleanup, so old references can stay until the next ordinary `goat-flow install`. Read the `remove` rows in `goat-flow install <project> --agent <id> --dry-run` before that install: they also name Markdown the project added itself, as the next entry explains.

**Symptoms:** A target upgraded to the current release has current `SKILL.md` files and manifest-listed references, but old per-skill Markdown files remain beside them, so agents that grep `references/` read superseded guidance with old `goat-flow-reference-version` frontmatter while setup and agent-skill audits pass.

**Why it happens:** Installation overwrites the files the manifest lists, and a copy-only upgrade never deletes files a merge removed from that list.

**Evidence:** A gruff-php upgrade on 2026-05-21 left `auth-authz.md`, `cicd-and-agent-surfaces.md`, `dependency-and-supply-chain.md`, and `secrets-and-data-exposure.md` under `.claude/skills/goat-security/references/` after they were merged into the v1.7.0 `identity-and-data.md` and `supply-chain-and-cicd.md` set. `src/cli/installer/apply.ts` (search: `function pruneSkillReferences`) removes approved, unchanged references after copying the skills. `src/cli/audit/check-agent-setup.ts` (search: `checkUnexpectedSkillReferences`) flags unlisted files, including a project's own Markdown.

---

## Footgun: `goat-flow install` deletes Markdown that a project adds to a goat skill's `references/` folder

**Status:** active | **Created:** 2026-12-28 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Where to put a project's own rules, and what the dry run must show when an installer step deletes files.
**Trigger phase:** SCOPE
**Incident count:** 3 | **Latest occurrence:** 2027-01-01

**Prevention:** An ordinary `goat-flow install` deletes these files without asking. Before you run it, read the `remove` rows in `goat-flow install <project> --agent <id> --dry-run` for each agent you install, and move every project file out first. Releases up to 1.22.0 leave these files out of that preview, so check the folder by hand there. Never put a project's own files in a goat skill folder. Keep codebase rules in `docs/coding-standards/` and link them from the instruction file. Keep repeatable how-tos in `.goat-flow/skill-docs/playbooks/`, marked `goat-flow-ownership: "user-owned"`. When changing cleanup, pass the paths and hashes from the revalidated preview to the writer. Test a concurrent edit, a new file, an unreadable directory and a file or link in place of the references folder.

**Symptoms:** A team's Markdown file disappears from `.claude/skills/goat-review/references/` after `goat-flow install`, which prints `(removed stale reference)`. If the file was never committed, Git can't bring it back.

**Why it happens:** `install` treats unlisted Markdown under a canonical skill's `references/` directory as stale, whoever wrote it. It skips new or changed files after the final preview. A reviewed `goat-flow upgrade` skips this cleanup, so these files stay: `src/cli/installer/apply.ts` (search: `if (!options.upgrade) removed += pruneSkillReferences`).

**Evidence:** Reproduced on 2026-12-28 with the source CLI at 1.22.0. In a throwaway project, `install --dry-run` reported `"remove": 0`, then `install` exited 0 and deleted `our-payment-rules.md` and `team/notes.md`. The first file survived in `docs/coding-standards/`, `.goat-flow/skill-docs/playbooks/` and `.claude/rules/`. The first fix crashed on a locked folder. `test/integration/setup-install-preview.test.ts` (search: `reports a skill folder it cannot open as blocked`) checks the refusal. Audit and preview now use `src/cli/installer/skill-references.ts` (search: `export function unlistedSkillReferences`). Give the project an instruction file before running a selected-agent audit.

**Recurrence 2026-12-28:** At `9912100c`, a second scan deleted a team file edited after admission. A file or link at `goat/references` also let the preview exit 0. The real installer now keeps the edit, a new file survives, and each invalid root blocks before writes. `test/integration/setup-install-preview.test.ts` (search: `keeps references created or edited after install revalidates its preview`) exercises the timing.

**Recurrence 2027-01-01:** The `goat-flow setup` prompt told agents to run `install` without a preview, so an agent that followed it deleted a team file unwarned. The prompt now previews first and names the files. `test/integration/setup-install-deny-reconciliation.test.ts` (search: `names team files that install deletes before showing any install command`) covers setup and upgrades.

---

## Footgun: Shipped Python run with `-E` cannot print every character to a pipe on Windows

**Status:** active | **Created:** 2026-12-08 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** When shipped Python prints text that came from a page or a user, set the output encoding in the code. The platform default and environment variables do not cover it.
**Trigger phase:** ACT

**Prevention:** Call `sys.stdout.reconfigure(encoding="utf-8")` before the first print in a shipped script or playbook snippet that prints page-derived text. Prove it on Windows with the output piped, as an agent reads it; a console window hides the fault.

**What happened:** On Windows, Python 3.13 run as `browser-use-python -E` with its output piped reported `cp1252` as the output encoding and raised `UnicodeEncodeError` printing U+2713. `-E` ignores `PYTHONUTF8` and `PYTHONIOENCODING`: with both set the encoding stayed `cp1252`, and without `-E` the same print exited 0. The GIF recorder prints the journey's result after the journey has run, so the fault would have cost the observation and the clip. With the reconfigure call the print exited 0. Linux wrote UTF-8 to a pipe under the C locale and did not reproduce the fault.

**Evidence:** `workflow/skills/playbooks/manual-test-gif-capture.py` (search: `sys.stdout.reconfigure`); `workflow/skills/playbooks/manual-test-gif.md` (search: `sys.stdout.reconfigure`). Not measured: `workflow/skills/playbooks/browser-use.md` (search: `document.querySelector('h1, p')`) prints page text through `browser-use`.

## Resolved Entries

> Historical record. These entries are no longer active traps.

## Footgun: A test that imports a shipped Python script leaves a compiled copy for npm to package

**Status:** resolved | **Created:** 2026-12-29 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Turn bytecode writing off before a test imports a script from `workflow/`.
**Trigger phase:** ACT

**Prevention:** Set `sys.dont_write_bytecode = True` before the import, or run the script as a program, which writes no compiled copy. After the suite, check that `git status` shows no `__pycache__` folder under `workflow/`.

**What happened:** A new test imported the screenshot script from its source folder. Python wrote `__pycache__/manual-test-screenshot.cpython-312.pyc` beside it. The package ships the whole `workflow` folder and Git did not ignore the file, so a release from that checkout could have included it. A folder comparison caught it; every test had passed. With the setting in place the suite leaves no folder, and `npm pack --dry-run` lists only the script.

**Resolution:** npm and Git now leave out every `__pycache__` folder under `workflow/`. With a compiled file in place, `npm pack --dry-run` lists only the two scripts.

**Evidence:** `test/unit/manual-test-screenshot.test.ts` (search: `sys.dont_write_bytecode = True`); `package.json` (search: `"!workflow/**/__pycache__"`).
