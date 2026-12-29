# ADR-076: Ship a script beside the playbook that runs it

**Status:** Accepted
**Date:** 2026-12-08
**Updated:** 2026-12-29

## Decision

The manual-test GIF playbook runs a recorder script that goat-flow installs beside it: `workflow/skills/playbooks/manual-test-gif-capture.py`, installed as `.goat-flow/skill-docs/playbooks/manual-test-gif-capture.py`. The playbook names the installed path and carries no copy of the code.

The script is a `system-owned` manifest entry with a `source`, a row in `SHARED_ARTIFACT_MIRRORS`, and a preflight parity check. It is not a playbook: it has no README row and no `goat-flow-reference-version` stamp, and the audit's playbook registry does not list it.

A later playbook may ship a script the same way when its procedure runs fixed code too long to paste as one command. It registers in the same places and gets a test that its playbook runs the installed path.

## Context

The playbook joined the 1.20.0 release candidate with its recorder as about 60 lines of Python in a heredoc. On 2026-12-08 an agent followed it and both policy hooks refused the command before Python started. The hooks inspect the body of a heredoc fed to an interpreter, and each line counted toward the 50-segment limit (`workflow/hooks/policy-input.mjs`, search: `50-segment policy inspection limit`). Commit `a7b5102c` changed the playbook to have the agent write the recorder to a file first, which works and costs a 60-line copy on every recording.

Every other shipped skill and playbook file was Markdown. Hook scripts already ship as `system-owned` manifest entries, and install copies any such entry (`src/cli/installer/apply.ts`, search: `copyManifestTemplates`), so the script needed registration and no installer change.

## Failure Mode Comparison

| Option | What fails | Why rejected or accepted |
| --- | --- | --- |
| Keep the recorder inline in the playbook | Both policy hooks refuse the command in every project that installs them. | Rejected. |
| Have the agent write the recorder to a file each time | The agent copies 60 lines per recording, a slip breaks the clip, and no test covers the code. Its strongest case: nothing new ships, and the playbook works without a reinstall. | Rejected: the copy repeats on every recording. |
| Change the hook limit for this command | Interpreter-fed code gets less inspection everywhere. | Rejected: hook policy does not change to admit one document's command. |
| Keep the script in this repository's `scripts/` folder | Projects that install goat-flow never receive that folder. | Rejected. |
| Install the script beside its playbook | A second kind of shipped file: each registration surface must enrol it by hand. | Accepted. |

## Consequences

Agents record with one command, and every project runs the same copy. Tests check that the script compiles, that it stops before the journey when the clip could not be saved, that the probe, recorder and fallback open the tested size, and that both copies of the playbook run the installed path (`test/unit/manual-test-gif-recorder.test.ts`, search: `compiles the shipped recorder as Python 3`).

An existing project needs install rerun before the playbook's command works there.

The recorder's frame rate and final hold are fixed in the script. The page and clip open at fixed default sizes unless the agent sets `TESTED_SIZE`, which applies to both (`workflow/skills/playbooks/manual-test-gif-capture.py`, search: `def read_sizes`). This changed on 2026-12-29: a recording at the default width reported a covered total as readable, because the failure appeared only at 1024 × 768. `REVIEW_PNG` saves a still from the same page, so the journey never runs twice for evidence. An agent shapes everything else through the journey it supplies. The recorder loads `journey.py` by path and nothing else from the journey directory.

The drift audit compares the mapped script with its source (`src/cli/audit/artifact-templates.ts`, search: `manual-test-gif-capture.py`). The stale-file sweep lists Markdown only (`src/cli/audit/check-artifact-integrity.ts`, search: `listTemplateMarkdown`), so it reports neither an unmapped script in the source folder nor a leftover one in a project. In this repository the registration contract covers the first gap: it lists every file in the source folder and fails on one with no manifest or mirror row (`test/contract/playbook-registration.test.ts`, search: `registers each source file under its installed name`). The sweep stays Markdown-only because a project's own playbook is exempt through an ownership marker in its frontmatter (`src/cli/audit/check-artifact-integrity.ts`, search: `isUserOwnedConsumerPlaybook`), and a script a project keeps beside one cannot carry that marker. A script renamed or removed later is retired through the retired-path registry (`src/cli/retired-paths.ts`, search: `RETIRED_PATHS`).

The installed copy sits in each project's tree, where a Python project's own lint and format checks reach it. The script stays within 79 columns, which a test holds (`test/unit/manual-test-gif-recorder.test.ts`, search: `default line length`). On 2026-12-08 it passed `ruff format --check` at 79 and 88 columns and `ruff check --select E,W,F` with ruff 0.17.6. No Python analyzer runs in this repository, so the compile and column tests are its only static checks here.

## Reversibility

Two-way. Removing the script means deleting its manifest entry, mirror row and preflight check, restoring the write-to-file step from commit `a7b5102c`, and retiring the installed copy from existing projects.
