# Add or change a built-in playbook

This guide is for goat-flow maintainers. A project that wants its own playbook needs none of it. See "Add your own" in the [playbook index](../../workflow/skills/playbooks/README.md).

## Change a playbook

1. Edit the source file in `workflow/skills/playbooks/`.
2. Copy it to `.goat-flow/skill-docs/playbooks/`. The two copies must stay byte-identical. The exceptions are `skill-quality-testing.md`, which installs as `.goat-flow/skill-docs/skill-quality-testing/README.md`, and the files in `skill-quality-testing/`, which install beside it.
3. If the playbook's purpose changed, update its description in the places listed under [Add, rename or remove a playbook](#add-rename-or-remove-a-playbook).
4. Run `npm run refresh:install-records`, then the checks at the end of this page.

## Required shape

Every playbook starts with this frontmatter. Replace `CURRENT_VERSION` with the current release in quotes. `scripts/bump-version.sh` updates it at each release.

```yaml
---
goat-flow-reference-version: CURRENT_VERSION
---
```

- Open with one or two sentences that say when to use it.
- Make `## Availability Check` the first H2. For a tool, give the exact command that proves it works. For written guidance, say when to load it.
- Put the main path first. Give one default way to do the job, then the exceptions.
- Stay under 3,000 body words. Some playbooks have a lower limit in `test/contract/skill-hardening-contracts.test.ts` (search: `rolloutBudgets`, `routedWritingBudgets`).
- Write for a project that only has the installed files. Never point at a file that exists only in this repository, and never pin a tool version.
- Label made-up examples as illustrative.
- Use Bash examples that both policy hooks allow. `test/unit/playbook-contract.test.ts` checks every one.

## One playbook or two

One file covers one reason to open it. `browser-use.md` and `page-capture.md` are separate because one looks at a live page and the other captures many pages from a script. Split a playbook when it needs unrelated tools. Merge two when readers usually need both, as with document and sentence problems in `writing-diagnostics.md`.

A folder of files, such as `skill-quality-testing/`, is only for files that share one purpose, one version and one index.

## Add, rename or remove a playbook

Change every place in this table. The tests and preflight catch most misses, but not a name left out of `AUTHORITY_PLAYBOOKS`.

| Place | What to change |
| --- | --- |
| `workflow/skills/playbooks/README.md` and its installed copy | The index row |
| `src/cli/audit/skill-docs-contract.ts` | `STANDALONE_PLAYBOOK_FILES`, which the setup audit reads |
| `src/cli/audit/artifact-templates.ts` | `SHARED_ARTIFACT_MIRRORS`, which the drift check reads |
| `workflow/manifest.json` | `required_files`, a `system-owned` row with its `source` in `file_ownership`, and the `directory_purposes` text. The installer copies files from this list |
| `workflow/setup/03-install-skills.md` | The copy list and the checklist |
| `scripts/preflight-checks.sh` | The word-limit list and the copy comparison |
| `src/cli/prompt/compose-quality-agent-setup.ts` | The description in the quality prompt |
| `.goat-flow/code-map.md` | The comma-separated list and the file tree |
| `test/fixtures/projects/index.ts`, `test/integration/audit-build.test.ts` and `test/integration/audit-drift.helpers.ts` | The fixture lists |
| `test/contract/playbook-precedence-doctrine.test.ts` | `AUTHORITY_PLAYBOOKS`, if the playbook has a `## Project Authority` section |

When you rename or remove a playbook, also add its old path to `RENAMED_PLAYBOOKS` in `src/cli/retired-paths.ts`. Upgrades then delete unedited copies and tell people where the content went. Then search the whole repository, including the learning loop, for the old name. Skills, `docs/skills.md`, other playbooks and tests can name it too.

Leave `workflow/manifest-snapshots/` alone. It records past releases.

## Check the result

Build first, because some drift tests run the compiled CLI.

```bash
npm run build
diff -r workflow/skills/playbooks .goat-flow/skill-docs/playbooks
node --import tsx --test test/unit/playbook-contract.test.ts test/contract/playbook-registration.test.ts
node --import tsx --test test/integration/setup-quality-lifecycle.test.ts test/integration/preamble-sync.test.ts
node --import tsx src/cli/cli.ts manifest --check
node --import tsx src/cli/cli.ts audit . --check-drift --check-content
npm run typecheck
bash scripts/preflight-checks.sh
```

`diff` should list only `skill-quality-testing.md` and the `skill-quality-testing` folder.
