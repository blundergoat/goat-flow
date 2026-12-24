---
goat-flow-reference-version: "1.22.0"
---
# actionlint

Use this when editing or reviewing a GitHub Actions workflow (`.github/workflows/*.yml` or `.github/workflows/*.yaml`), or when the user names actionlint. actionlint is an optional linter that finds mistakes in workflow files. goat-flow never runs it, and no goat-flow check needs it.

> **Illustrative examples - shape only; never evidence.** `ci.yml` below stands for the workflow file in scope.

## Availability Check

```bash
command -v actionlint
```

If this prints a path, check the program before running it:

1. List the file at that path and follow any link to the real file. Stop if its owner is not the current user, root or an administrator, or if every user on the machine can change it or the folder that holds it.
2. If the real file is inside the project, run it only when the user or the project's instructions name that copy.
3. Read the version:

```bash
actionlint -version
```

If the program is missing, fails a check, or the user or project declines it, go to **Manual review**. Never install, update or remove actionlint. If the user wants it, point them to **Optional tools** in this folder's `README.md`.

## Project Authority

Project conventions govern whether actionlint runs, which copy to use, which workflow files are in scope and whether its script checks stay on. When no project convention answers a point, use this playbook's defaults. Explicit current instructions, the authoritative project hierarchy and any stricter active skill gate stay higher. Project conventions cannot override safety, accepted architecture, verified facts, evidence requirements or verification gates.

## Boundary

- **In scope:** workflow files under `.github/workflows/`.
- **Out of scope:** every other YAML file. An `action.yml` is not a workflow: actionlint reports false errors such as a missing `jobs` section for it.
- **Read-only:** actionlint reports problems and edits nothing. Never run `-init-config`, which writes a config file into the project.
- **Not security proof:** a clean result is not a security clearance. Review permissions, secrets, untrusted input and third-party actions separately.

## Run on named files

Name each workflow file you changed or were asked to review:

```bash
actionlint .github/workflows/ci.yml
```

- **Always name files.** Without one, actionlint checks every workflow in the repository. Do that only when the user asks for all of them.
- **Leave the script checks on.** actionlint uses ShellCheck for shell scripts in `run:` steps and Pyflakes for Python ones, when they are installed. Both only read the script. Give each installed one the same file check as actionlint. If one fails, turn it off with `-shellcheck=` or `-pyflakes=`. If the one you need is missing or off, say that those scripts were not checked.
- **Read the project's config first.** actionlint loads `.github/actionlint.yaml` or `.github/actionlint.yml` by itself. An `ignore` rule there hides matching problems and can turn a broken file into exit status 0. Report every ignore rule that covers a checked file.

## Read the result

| Exit status | Meaning | Next step |
|---|---|---|
| 0 | No problem was reported for the named files | Report it with the version, the files, any script check that was missing or off and any ignore rules |
| 1 | At least one problem was reported | Open each reported line and confirm the problem before proposing a change |
| 2 | An option was wrong, so no file was checked | Correct the command and run it again |
| 3 | A fatal error, such as an unreadable file, so there is no complete result | Fix the cause and run it again, or go to **Manual review** |

Exit statuses 2 and 3 are failures of the run. Never report them as a clean file or as a workflow problem.

Each problem shows a file, a line, a column, a message and usually a rule name in brackets, such as `[job-needs]`. Treat it as a lead:

- A `[shellcheck]` or `[pyflakes]` message is about a script in a `run:` step. Fix real bugs, such as an unquoted variable that can hold spaces. Leave style-only messages alone unless the user wants them fixed.
- An unknown runner label can be a self-hosted runner, or a label newer than the installed release. Check the project's runner setup before changing it.
- An unknown key, event or action input can also be newer than the installed release. Check GitHub's current documentation.

Propose a change only when the task allows edits. Change the workflow, never the config, to make a problem go away, unless the user chooses an ignore rule.

## Manual review

Use this when actionlint is missing, skipped or withheld, or when its run failed. Open every workflow file in scope and check:

| Area | Check |
|---|---|
| Workflow keys | `on` and `jobs` exist; every job has `runs-on`, or `uses` for a reusable workflow; every step has either `run` or `uses`; keys sit at the right level and are spelled correctly |
| Expressions | Every `${{ }}` closes; each context, such as `github`, `needs`, `matrix` or `steps`, is available where it is used; each referenced step id, output and matrix key exists |
| Job dependencies | Every name in `needs` is a job in the same file, no jobs wait for each other, and a job that reads `needs.<job>` lists that job |
| Reusable workflow inputs | For a local `uses: ./...`, open the called file: every required input and secret is passed, no unknown input is passed and types match. For another repository, read the pinned version or mark it unchecked |

Report it as a manual review and name the files. Never report a lint result, a version or an exit status for a run that did not happen. Also say what remains unchecked: actionlint's other rules, `run:` script contents, and any called workflow or action you could not open.

## Verification Gate

Before reporting:

1. Every workflow file in scope was either linted by name or reviewed by hand, and the report says which.
2. Each lint result carries its command, its version and its literal exit status from this session.
3. Ignore rules that cover a checked file are listed.
4. Each reported problem was confirmed at its line in the current file.
5. Nothing was installed, and no config file was created or changed.

After fixing a problem, run the same command again. A lint pass does not show that the workflow runs: only a real run on GitHub does.

## Troubleshooting

| Symptom | Cause and next step |
|---|---|
| Exit status 0 with no output, but the file looks wrong | An `ignore` rule may hide the problem. Read `.github/actionlint.yaml` or `.github/actionlint.yml` |
| Errors about missing `on` or `jobs` | The file is an action or other YAML, not a workflow. Leave it out |
| The user wants workflow mistakes only | Turn the script checks off with `actionlint -shellcheck= -pyflakes= <file>` and say so in the report |
| Two machines report different problems | Compare `actionlint -version`, the config file and whether ShellCheck and Pyflakes are installed |

## Related References

- `README.md` in this folder (search: `Optional tools`): how the user installs, updates or skips actionlint.
- goat-security's `supply-chain-and-cicd.md` reference: security review of CI/CD workflows.
