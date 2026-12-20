# Dashboard Reference

Launch: `npx @blundergoat/goat-flow@latest dashboard .` (or `npx @blundergoat/goat-flow@latest dashboard . --dev` for live reload)

## Local Access Boundary

The dashboard is a local privileged control plane. Each server process prints a URL containing an ephemeral token, injects that token into the browser boot payload, and clears it from the visible address bar after load. All `/api/*` requests and `/ws/terminal/:id` attaches require the current token; side-effectful HTTP routes also reject browser requests whose `Origin` is not the dashboard's own localhost origin. The token is process-local only and must not be written to dashboard state, terminal session metadata, localStorage, or PTY environment.

Read-only browsing and audit routes may still inspect arbitrary local paths selected in the UI after token authorization. Side-effectful routes are guarded by the same token boundary, and terminal creation still validates that the requested project path is an existing directory.

Successful dashboard operations append redacted evidence-envelope records to `.goat-flow/logs/events/*.jsonl`. The trace records terminal creation, prompt launch/send, audit runs, setup or quality prompt generation, and project-list changes without storing full prompt text, terminal scrollback, or uploaded file contents. Inspect it with `goat-flow events tail . --limit 20`.

## Views

The collapsible side menu opens Home, Prompts and Workspace. **Managers** contains Hooks, Plans, Skill Evaluator and Instruction Evaluator. **Operations** contains Projects, Quality and Setup. Use the header to switch or rename the project, select a Runner, open Settings or About, or switch themes.

### Home

Run an audit, resume an active session or follow the recommended next action. The overview summarizes install, harness, learning-loop and quality status. Expand an agent to inspect harness health and the advisory enforcement matrix. The lower panels show installation checks and learning-loop index freshness. Use `Regenerate index` to rebuild stale indexes for the selected project.

### Plans

Plans milestone browser for the selected project (route ID `plans`). Surfaces
`.goat-flow/plans/` plan directories, milestone status, and checkbox progress.
The plan list can update `.goat-flow/plans/.active` for the selected project.
The canonical backing endpoint is `/api/plans`; `/api/tasks` remains a
deprecated compatibility alias for older dashboard clients.

### Quality

Select a target agent and assessment mode to preview the quality prompt and review saved trends. The preview uses cached audit results when available. `Regenerate` requests a fresh audit. `Run Quality Assessment in Runner` opens a new Workspace session with the Runner selected in the header.

### Setup

Guided setup flow. Detects your project stack and existing configuration, lets you pick a target agent from the manifest-backed registry, then generates a setup prompt you can preview and launch directly in a terminal session.

### Skills

Open **Skill Evaluator** under **Managers**. Paste Markdown or upload local files to evaluate a draft skill, reference or bundle before installing it. Below the evaluator, inspect structural scores, warnings and metric profiles for installed skills and shared references. Use `Re-audit all` to refresh the cached scores.

### Instruction Evaluator

Open **Managers → Instruction Evaluator** to check the selected project’s root `AGENTS.md` and `CLAUDE.md`. The dashboard fetches a fresh report from `GET /api/instruction-evaluator?path=<project>` when you enter the page or switch projects. Expand a finding to see the evidence, the proposed change or decision, and how to verify it. Return to the page after changing a file to check the result.

**Scoring guide** shows the checks that contributed to each file. The weights are 25% for npm scripts, 20% for permissions, 15% each for workflow steps, verification and context length, and 10% for local Markdown links. Each file uses only categories with confirmed passes or failures. The overall score averages the contributing file scores. A dash means no score. Zero means every assessed check failed. Amber marks scores below 80.

Check the coverage label even at 100. A file or rule may be unavailable or unverified. Conflicting permissions still need your decision and carry no automatic penalty. The checks cannot predict how an agent will follow your instructions.

Choose **Any agent**, **Claude** or **Codex** independently of the Runner. Use **Edit** to tailor the review, then **Copy prompt** and paste it into your agent. Copying never launches a session or sends the prompt to the server. The prompt excludes report data and works even if the report fails to load. Each recipient keeps a separate draft in memory. **Reset prompt** restores the selected draft after confirmation. Switching projects or reloading clears all edits.

### Hooks

Each switch saves one choice for the selected project in `.goat-flow/config.yaml`. The card groups agents detected in that project. **Configured** means the local setup is in place. Open **Agent details** for setup instructions, support limitations and repair commands.

**Feedback unavailable** means the agent cannot see the hook’s result automatically. **Unsupported** means Goat Flow skips registration for that agent.

Antigravity queues Gruff feedback for the next model call in the same conversation. The Hooks page shows **verified on an earlier build** because the last Windows and WSL delivery checks predate the queue changes. Its Stop hook can resume the turn once to address a safety finding.

For release checks, expand **Maintainer diagnostics** inside **Agent details**. It shows the recorded delivery status for each agent, including evidence from earlier builds. Only `effective` confirms delivery for the current build.

Choose **Needs attention** for missing registrations, outdated files, trust issues, failed delivery or outstanding runtime checks. **Drift** shows where the saved choice and the installation disagree, including a hook that stayed registered after you disabled it.

**Milestone clock reminders** is off by default. Enabling it registers the hook. Each session still needs a [selected milestone](cli.md#milestone-clock-reminders). In interactive Codex CLI 0.179.0 on WSL2 Linux x64, tell `goat-plan` “I’m in interactive Codex. Use clock reminders for this launch.” Other sessions use manual selection. If activation reports `manual-fallback`, an earlier choice may still apply. Select or release it with the CLI. Disabling reminders clears all saved selections in this checkout. Reminders leave the clock and receipt unchanged.

`Sync official hooks` repairs hook files and registrations while keeping your enabled choices. Review local differences before replacing files. For a project upgrade across all enrolled agents, choose `Review project upgrade`, inspect the changes and select `Apply reviewed upgrade` to confirm.

### Projects

Multi-project browser. Lists immediate non-hidden folders beside the launch project plus paths registered through Add Project. `Refresh Status` updates lightweight setup/version state without creating project identity markers. `Open audit` switches to Home for the full report. Archive hides a project from the active table while retaining its checkout-local identity, title, and aliases; expand Archived to Restore it. Explicitly registered projects follow a stable identity where possible: git remote hash first, then a local `.goat-flow/project-id` marker for non-git goat-flow projects, then absolute path fallback. The marker and archive state remain gitignored local dashboard state.

### Prompts

Deprecated: this page may be removed. [Share how you use it](https://github.com/blundergoat/goat-flow/issues/70) before a removal decision.

Filter the list by category or Favorites. Search matches names, descriptions and prompt text within the current filter. With search empty, starred prompts appear first. Select a row to preview the prompt for the current Runner.

- `Copy` copies the preview. `Launch with <runner>` includes any **Extra context** and opens a new Workspace session.
- `New Custom` opens the editor. `Duplicate` starts a copy of the selected prompt. Custom prompts also offer `Edit` and `Delete`.
- Outside form fields, `/` focuses search, `↑` and `↓` wrap through visible prompts, and `Enter` launches the selection without the extra context. `Esc` closes the editor first, then clears search, then clears the selection.

Good default presets to start with:

- `Debug UI in Browser` routes to `/goat-debug` and diagnoses browser-visible bugs with live browser evidence. It checks for `browser-use`, asks for the URL and symptom, captures page state and screenshots, then maps the evidence back to source before proposing a fix.
- `Fix Bug` runs `/goat-debug` from diagnosis through a minimal fix and post-fix verification, pausing for your approval before the fix plan and again before implementation.
- `Review Uncommitted` runs `/goat-review` as a pre-commit gate for MUST-level findings only.
- `Pre Walk-Through with Draft Targeted Testing` turns a PR and issue into reviewer questions plus targeted local UI test tasks.
- `Test Plan vs Code Changes` compares a proposed test plan against the actual diff and calls out coverage gaps.
- `Break Into Milestones` turns a feature brief into testable `/goat-plan` milestones.
- `Security Assessment` starts a `/goat-security` quick scan or full threat assessment.

### Workspace

Deprecated: this page may be removed. [Share how you use it](https://github.com/blundergoat/goat-flow/issues/70) before a removal decision.

Select a session under **Active** to switch terminals across projects. To stop one session, choose `End` on its row and confirm. Under **Recent**, `Clear history` removes local history and keeps `active` sessions available. Wait for new sessions to finish starting before clearing history. The dashboard also requests deletion of sessions still marked `starting`.

`+ Launch from prompts` opens the prompt library and focuses search. Drag images onto the terminal pane to attach them to the next prompt.

### Settings

Check which agents are installed and their versions. When the embedded terminal is available, `Terminal` selects an installed agent as Runner and opens a session. The Terminal panel shows the idle timeout and session limit. Manage registered paths in Projects.

### About

The header's `?` button opens a guide to goat-flow, audit and quality, skills, hooks, the learning loop and the execution loop.

## Terminal

- Supports runners from `workflow/manifest.json`; terminal binary names, setup surfaces, and prompt invocation style are injected from the manifest-backed agent registry
- WebSocket-based PTY sessions via xterm.js
- The default idle timeout is 480 minutes (8 hours). The server reads `terminal.idle-timeout` in minutes from the launch project's `.goat-flow/config.yaml` at startup. Set it to `0` to disable idle cleanup.
- Maximum 10 concurrent sessions
- Server session states are `starting`, `active` and `terminated`.
- Presets with `mayWriteFiles: false`, unclassified launches, and investigator sessions request reporting access; explicit builders and ordinary sessions use workspace access.
- Codex reporting sessions use a native read-mostly profile with narrowly writable ignored paths. Quality writes belong to the controlling workspace for process/skills mode and the selected target for agent-setup/harness mode.
- Claude reporting sessions use an isolated permission overlay: reads remain available, tracked edits and write-capable shell commands are denied, and finalized quality reports are deny-listed against agent edits.
- Claude quality persistence uses one draft under the report owner's gitignored `.goat-flow/logs/quality/staging/` directory. The server claims the draft, validates and scrubs it through the `quality save` core, persists the report, deletes the draft, and writes a receipt.
- Competing dashboard processes skip live draft claims. Stale claims produce rejection receipts, and shutdown removes only claims owned by that process.
- Unsupported Claude controls fail closed instead of reopening workspace access. Other runners rely on their available prompt and hook guardrails.

## API Endpoints

All `/api/*` requests require the dashboard token described in [Local Access Boundary](#local-access-boundary). For POST and DELETE requests, the server also checks the browser's `Origin` header when present.

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/health` | GET | Health check |
| `/api/audit` | GET | Run audit and return JSON results, including effective `hookCoverage` and per-agent advisory enforcement matrices |
| `/api/setup` | GET | Generate setup prompt |
| `/api/setup/detect` | GET | Detect project stack and agents |
| `/api/quality` | GET | Generate quality-assessment prompt, including `auditCacheStatus` (`hit`, `miss`, or `bypass`) for dashboard cache visibility |
| `/api/quality/history` | GET | Persisted quality-history rows and latest trend summary |
| `/api/quality/evaluate` | POST | Score pasted Markdown or an uploaded bundle and return a report with improvement tips |
| `/api/skill-quality/inventory` | GET | List installed skill/reference artifacts the dashboard can score |
| `/api/skill-quality` | GET | Score one installed skill/reference artifact and return the metric breakdown plus a runner-prompt preview |
| `/api/instruction-evaluator` | GET | Check root project instructions and return scores, coverage, evidence and priority findings |
| `/api/agents/installed` | GET | Detect installed agent runtimes |
| `/api/browse` | GET | List non-hidden subdirectories and flag detected projects for the path picker |
| `/api/index/regenerate` | POST | Rebuild the selected project's learning-loop indexes and return their freshness |
| `/api/plans` | GET | Plan milestone state for the selected project |
| `/api/plans` | POST | Set the selected project's active plan in `.goat-flow/plans/.active` |
| `/api/tasks` | GET/POST | Deprecated alias for `/api/plans` |
| `/api/projects/list` | GET | Return saved dashboard state and non-archived folders beside the launch project |
| `/api/projects/list` | POST | Save the dashboard's registered project list and migrate it to identity-keyed records |
| `/api/projects/status` | GET | Project state classification (`bare`/`partial`/`v0.9`/`outdated`/`current`/`error`) plus dashboard project identity |
| `/api/projects/archive` | POST | Hide a project from the active list while keeping its saved record |
| `/api/projects/restore` | POST | Return an archived project to the active list |
| `/api/hooks` | GET | Desired and effective hook state for the selected project, including per-agent severity, first broken link, and repair guidance |
| `/api/hooks` | POST | Sync official hook files and registrations for the selected project |
| `/api/hooks/:hookId/toggle` | POST | Enable or disable one hook; updates `.goat-flow/config.yaml` and reconciles per-agent hook config files |
| `/api/upgrade` | GET | Preview the project upgrade for all enrolled agents |
| `/api/upgrade` | POST | Apply the confirmed upgrade using its `reviewId` and return refreshed hook states |
| `/api/terminal/create` | POST | Start a terminal session; accepts `accessMode: "workspace" \| "reporting"`, applies supported runner-specific reporting enforcement, and defaults omitted values to `workspace` |
| `/api/terminal/list` | GET | List sessions that have not terminated |
| `/api/terminal/sessions` | GET | Return the same sessions with age and idle duration in seconds, the session count and the server limit |
| `/api/terminal/:id` | DELETE | End a terminal session |
| `/api/terminal/:id/upload-image` | POST | Upload one or more images attached to an active session; persists to `.goat-flow/logs/uploads/<session>/` and returns an attachment note for the runner |

## Design ethos: utilitarian, not decorative

The dashboard is a local operations console for AI coding workflows, not a landing page or marketing surface. When adding or changing UI, run through this anti-convergence checklist before declaring done. Apply only the parts that fit a utilitarian operations tool.

- **Purpose** - what operational decision does this view support? If it has no decision, it is documentation; consider whether it belongs in `docs/` instead.
- **Density** - every panel earns its space. Default to a denser layout than a typical SaaS landing page; whitespace is for separating noisy regions, not framing single elements.
- **Scannability** - operators arrive mid-task. Place the highest-signal data top-left, and use letter grades, badges, or counts before paragraphs.
- **Differentiation** - the dashboard's job is to surface goat-flow's audit/harness/quality state. Generic AI-assistant UI patterns (chat bubbles, animated typing, illustrative empty states) usually pull the eye away from that data.
- **Tone** - neutral, technical, lower-case status words ("audited just now", "12 skills audited"). Avoid celebratory copy ("Awesome!", "All set!") and apology copy ("Oops!").
- **Constraints** - `.gf-*` CSS classes, theme variables (`--surface-base`, `--surface-elevated`, `--text-primary`), and Alpine for interactivity. No new heavy dependencies, no decorative motion, no framework swap "while we're in here".
- **Typography / colour / motion fit** - typography is monospace-leaning for evidence, sans-serif for status; colour is reserved for severity (`is-a`/`is-b`/.../`is-f`, `is-low`); motion is restricted to load spinners and disabled-button feedback. Anything else needs a justification tied to an operator decision.

When in doubt, look at Skill Evaluator or Home for examples of how to present operational data.
