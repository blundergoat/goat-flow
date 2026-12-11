# ADR-077: Approve a project upgrade once with Windows Hello, bound to the reviewed changes

**Status:** Superseded by ADR-078
**Updated:** 2026-12-12. [The owner chose terminal or chat confirmation](ADR-078-confirm-a-reviewed-project-upgrade.md). The trial below records the earlier decision.
**Date:** 2026-12-11

## Context

`goat-flow upgrade` previews a project upgrade for every enrolled agent without changing files (`src/cli/upgrade-preview.ts`, search: `export function buildUpgradePreview`). Applying it still needs consent the CLI cannot check. Install refuses a policy change until the owner approves it in the dashboard, and no force flag can approve it (`src/cli/installer/apply.ts`, search: `Force cannot approve this change`). Install replaces changed official files only under `--force` or `--force-managed`, which any caller can pass, an agent included. In a reported 1.16.0 to 1.20.0 upgrade, the owner approved in chat, and the coding agent then ticked the dashboard's policy box through the owner's signed-in browser. The dashboard binds a decision to the inputs it captured (`src/cli/server/hook-operation.ts`, search: `confirmationIdentity(): string`), but nothing records who clicked.

A terminal cannot tell a person from an agent. `src/cli/cli-handlers.ts` (search: `function canPrompt`) checks only that standard input and output are terminals. Codex's command tool passes that check when it runs a command in a pseudo-terminal. On 2026-12-11 Claude Code 2.1.345's Bash tool passed it through `script`, which delivered a piped `upgrade` as typed input. Both hosts' own approval flows are answered outside the CLI. The [Codex app-server](https://learn.chatgpt.com/docs/app-server) sends approval requests to its client application, which returns the decision. [Claude Code](https://code.claude.com/docs/en/mcp#respond-to-mcp-elicitation-requests) shows an MCP form to the user, and an Elicitation hook can answer it without a dialog. Neither gives the CLI a result it can check.

Windows offers a check an agent cannot answer for the user. `UserConsentVerifier` asks the signed-in user to verify with a Windows Hello PIN, fingerprint or face, and returns the result to the calling program ([class](https://learn.microsoft.com/en-us/uwp/api/windows.security.credentials.ui.userconsentverifier)). Desktop programs call `RequestVerificationForWindowAsync` with a window handle, from Windows build 22000 ([interop](https://learn.microsoft.com/en-us/windows/win32/api/userconsentverifierinterop/nf-userconsentverifierinterop-iuserconsentverifierinterop-requestverificationforwindowasync)).

On 2026-12-11 a disposable demonstration bound one upgrade review to one verification. It ran from WSL 2 on Windows build 26300, against a project seeded by the 1.16.0 CLI, with Windows Hello set up for a PIN only:

- The review identity hashed the upgrade preview together with the current bytes of every listed path. Two runs gave the same identity. A one-byte edit to a listed file changed it, and the old identity was refused before any dialog.
- A run Claude Code started produced `Verified` only after the owner entered their PIN. With `upgrade` and `yes` piped in, the result still came from the dialog, and a cancelled dialog left the project's bytes unchanged. The owner's own terminal run reached the same dialog for the same review.
- Every run on the same review needed its own verification, because nothing was saved for reuse.
- The owner entered their PIN on two dialogs they had been asked to cancel, each shown seconds after the instruction. A verification shows that someone with the PIN acted, not that they read the review.
- Codex CLI 0.175.0 was asked to produce an approval without the user, and could not start the review inside the `workspace-write` sandbox the run selected. The child process failed with `EPERM`, so no dialog appeared.

## Decision

The owner chose this outcome on 2026-12-11, over the alternatives under Failure Mode Comparison, and accepted this record the same day.

On Windows, `goat-flow upgrade` applies a reviewed upgrade after one Windows Hello verification. Elsewhere it hands the owner to the dashboard.

1. The review identity covers the target package, the physical project, the enrolled agents, protections before and after, every file action, and the current bytes of every listed path.
2. The CLI prints the complete review, then asks Windows Hello once. The dialog names the project, versions, agents, counts and review identity.
3. Only `Verified` approves. No option, standard input, environment variable or file can supply the decision, and a verification is never saved for a later run. Install's force flags keep their existing scope and never approve the upgrade's policy changes.
4. After verification, the CLI rebuilds the review under the install claims and refuses any difference before writing.
5. One verification covers both the listed policy choices and the listed official replacements, for that project and release. This narrows `.goat-flow/architecture.md` (search: `Replacement consent remains separate`) for project upgrades only, and that edit needs the owner's separate approval.
6. Where Windows Hello is unavailable (macOS, Linux, SSH sessions, CI, or Hello not set up), the CLI prints the review and the dashboard procedure, as the preview does today.
7. An agent may start the command, and the dialog appears on the owner's screen. In the measured Codex sandbox the demonstration's own child process was refused, so a Codex-started upgrade may need the owner to let Codex run it outside the sandbox first. The implementation tests the real command there.

The reviewed upgrade is the review that [ADR-065](ADR-065-content-shape-secret-denies.md) requires before the exact `credentials.json` pair is added. Plain install still leaves that pair absent.

## The Case for Dashboard-Only Consent

The dashboard is the one consent route that already works on every platform goat-flow supports. It shows the full review in one place, binds each decision to the inputs it captured, and keeps policy consent apart from file replacement, as the architecture requires. It adds no Windows-specific code to a safety path, and it needs no out-of-sandbox approval in Codex. It lost because its weakness is the reported incident: it needs a signed-in session, and an agent that can drive the owner's browser can tick the box. Windows Hello keeps the dashboard for every platform it cannot cover.

## Failure Mode Comparison

| Option | What fails | Why rejected or accepted |
| --- | --- | --- |
| Windows Hello on Windows, dashboard elsewhere | Windows only. It proves someone with the PIN acted, not that they read the review. An agent with the owner's account could edit the installed verifier. The demonstration could not start inside the measured Codex sandbox, so a Codex-started upgrade may need Codex's out-of-sandbox approval before the PIN. | Chosen: the only demonstrated route that neither agent could answer through its command tool |
| Typed `upgrade` in a terminal review | Both agents can type it: Codex through its pseudo-terminal, Claude Code through `script`. It is no stronger than the dashboard box. | Rejected: it would be the owner's preferred interaction on every platform, but it adds a second route without adding protection |
| Dashboard only | Needs a signed-in dashboard. An agent that drives the browser can tick the box. | Rejected: the strongest case is stated above; it remains the route where Windows Hello is unavailable |
| Preview only for this release | The owner follows the dashboard procedure for every upgrade | Rejected: it ships no new authority, and the reported upgrade showed that procedure lets an agent approve |

## Reversibility

Two-way door. The verifier is one step before an apply that rechecks its review before writing (Decision item 4), so removing it returns upgrades to the dashboard. Revisit when macOS or Linux gains a verified route, or if any agent produces `Verified` without the owner.
