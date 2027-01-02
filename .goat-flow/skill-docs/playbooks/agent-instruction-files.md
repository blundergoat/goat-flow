---
goat-flow-reference-version: "1.22.0"
---
# Review and improve agent instruction files

Use this when an agent follows stale instructions, two agents take different actions on the same task, or someone asks you to set up, review, shorten or fix project instructions. It covers `CLAUDE.md`, `AGENTS.md` and the Copilot and Antigravity files, in one project or several directories with their own rules.

## Availability Check

Start with the project files you can read. The review needs no special CLI or second agent. If a command, configuration or linked guide is unavailable, mark the claim unverified and say what would settle it.

## Project Authority

Project policy governs file ownership, approval, required sections and checks. Use these defaults when no project convention applies. This playbook cannot override current instructions, safety boundaries, accepted architecture, verified facts, evidence requirements or verification gates.

## Intent and scope

A new agent should be able to find the right source, act within its permissions and prove the result. Start with a real task in the project that exercises the instructions.

- **Review only.** Report findings and proposed wording. Leave files untouched.
- **Edits requested.** Check the existing approval rules before writing. Record existing changes and preserve other contributors' work. A proposed permission change cannot authorise its own edit.
- **One file present.** Improve that file. Create a peer only when asked or required by the project, and read the common trap below first.

## 1. Find the rules that apply

| Agent | Project files it reads |
|---|---|
| Claude Code | `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` and `.claude/rules/**/*.md`. With none of the three `CLAUDE` files in the working folder or above it, Claude Code reads `AGENTS.md` instead, unless the user turned that off |
| Codex | `AGENTS.md`. An `AGENTS.override.md` replaces the `AGENTS.md` beside it |
| GitHub Copilot | `.github/copilot-instructions.md` and `.github/instructions/**/*.instructions.md`. Some features, such as Copilot CLI and code review, also read `AGENTS.md` and `CLAUDE.md` |
| Antigravity | `AGENTS.md`, `GEMINI.md` and `.agents/rules/*.md`, but not rules in subfolders. It silently skips a rule file whose frontmatter has no valid `trigger` |

**Common trap:** once a project has a `CLAUDE.md`, or you add your own `CLAUDE.local.md`, Claude Code stops reading `AGENTS.md` by default. A rule that lives only in `AGENTS.md` then never reaches it. Put the rule in both files, or import one from the other with `@AGENTS.md` in `CLAUDE.md`. Older versions of Claude Code may need that import even when `AGENTS.md` is the only file. These defaults change between releases, so check the agent's own documentation when a rule seems to be ignored.

1. Pick a real target path. Read the root instructions and applicable guidance along the path to it. Check for overrides, imports, linked files and scoped rules. Repeat for each distinct scope.
2. Identify which agent reads each file. Follow links and generated-file notices to the editable source. Check which rules apply to the target path and which instruction wins. Look for setup templates or generators that could undo an edit.
3. Compare the decisions each agent would make. Preserve intentional differences in tools, permissions, commands and paths. If two policies conflict and authority is unclear, quote both and ask about that decision before changing it.

## 2. Check claims against the project

For each suspect line, record the instruction, the evidence and the action an agent would take. A missing tool alone does not prove a documented command is stale.

| Check | Evidence to inspect | Smallest useful fix |
|---|---|---|
| What is this project and where do I work? | Entry points, build configuration, maintained overview | Correct the purpose, working directory or source path. |
| What can I change and when must I stop? | Local policy, approvals, hook registrations and implementations | Name the protected action, trigger and exception. Distinguish a written rule from an enforced check. |
| Which command do I run? | Task definitions, CI steps, tool help and the script each command calls | Correct the command, flags and prerequisites. Drop a duplicate check only if the other command covers the same inputs and failure cases. |
| Which file owns this behaviour? | Imports, generator inputs, output headers, manifests and tests | Point to the source and refresh step. Check for hand-maintained files inside generated directories. |
| What counts as done? | Required gates, test selection, failure handling and handoff rules | State what evidence is needed and what to do on a failure or skip. |

Inspect commands before running them. Use only authorised, safe checks. Never deploy, install dependencies or perform a destructive action just to verify documentation.

## 3. Choose the smallest edit

Fix unsafe or contradictory guidance first, then stale facts, then repetition. For each proposed edit ask which action would change if the line disappeared.

- Keep frequent decisions, safety boundaries and required checks easy to scan. Put specialist detail in an existing guide with a direct link and a clear trigger.
- Give each shared rule one meaning. Keep it visible to every agent that needs it, even when one agent cannot read the other's file.
- Preserve meaningful words such as **only**, **before**, **after** and **unless**. Check both the ordinary case and the exception after shortening a rule.
- Respect existing size limits. Split crowded paragraphs by decision. Avoid importing another project’s rules or introducing a new checker for a wording fix.

**Illustrative placeholder rewrites.** These show wording only and never count as evidence. Replace bracketed text with verified project facts. Omit clauses that do not apply.

| Vague instruction | Actionable wording |
|---|---|
| Run the appropriate tests. | For changes under `[path]`, run `[command]` from `[directory]`. If it skips `[required check]`, run `[fallback]`. |
| Regenerate files when needed. | Edit `[source]`, run `[refresh command]` and compare `[output]`. Maintain `[exception]` directly. |

## Verification Gate

1. Reopen the final files. Resolve relative Markdown links from the document's directory, repository paths from the project root and command paths from the documented working directory. Check command names and flags against their owners. If a tool parses headings, tables or code spans, verify the format it actually reads.
2. Walk through a read-only question, a permitted edit and an action requiring approval. Use real paths in each affected scope. For each agent, name the first action, stop point and required proof. Walk through restricted actions on paper only.
3. Run the project's applicable instruction, documentation and consistency checks when authorised. Check the final diff for lost safeguards, accidental changes to provider-specific guidance and unrelated edits.
4. Report what changed or what you recommend, with a file and searchable phrase, effect, simplest fix and verification result. Separate confirmed defects from optional cleanup. Identify skipped checks and unresolved decisions.

## Troubleshooting

If a check rejects equivalent wording, inspect its assertion and required section. Preserve the required wording unless changing that contract is in scope. If a link works only in the author's checkout, point to a file the receiving project actually has or include the essential rule inline.

## Related References

Use [Writing Agent-Facing Instructions](./writing-agent-facing-instructions.md) for wording and placement. Use [Test Selection](./test-selection.md) when choosing checks for changed behaviour.
