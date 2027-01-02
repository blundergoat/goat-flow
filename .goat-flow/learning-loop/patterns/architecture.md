---
category: architecture
last_reviewed: 2027-01-02
---

## Pattern: UNSET sentinel + recursive merge for layered CLI overlays

**Context:** A CLI merges three or more configuration layers (defaults, project file, user file, flags) and some layers legitimately set falsy values such as `0`, `""`, or `false`. A `value || DEFAULT` merge drops those, and `undefined` cannot distinguish "unset" from "set to nothing".

**Approach:** Emit a dedicated `UNSET` sentinel for every option a layer does not set, never `undefined`, and have the merge skip `UNSET` keys so silence falls through to the layer below. The layer-side check must be `value === undefined ? UNSET : value` (or `value ?? UNSET`); `value || UNSET` reintroduces the bug. In TypeScript, `const UNSET = Symbol("UNSET")` is a strong sentinel.

**Evidence (EXTERNAL_REFERENCE):** mini-swe-agent PR #684 (merged 2026-01-05) added `UNSET` and `recursive_merge` in `src/minisweagent/utils/serialize.py`; `src/minisweagent/run/mini.py` maps `--cost-limit` with `cost_limit if cost_limit is not None else UNSET` so `--cost-limit 0` survives.

**When not to use:** One or two layers with no falsy-value contracts; plain `??` is enough. No goat-flow code uses the sentinel yet.

## Pattern: Hot-import deferral for slow CLI dependencies

**Context:** Every top-level import of a CLI entry module loads on every invocation, including `--help` and fast subcommands, so a heavy dependency needed by one subcommand taxes all of them.

**Approach:** Import heavy modules inside the handler that needs them. Goat-flow already does this: `src/cli/cli.ts` keeps only lightweight parser, help, dispatch, error, and version imports at module scope, and `src/cli/cli-handlers.ts` loads audit, setup, and evidence code per command (search: `await import("./audit/audit.js")`). The same rule applies to hook launchers, because the Claude PreToolUse registration starts a Node process on every Bash tool call (`workflow/hooks/agent-config/claude.json`, search: `run-hook.mjs`). Time `node dist/cli/cli.js --help` before and after a deferral and keep only the ones that move the number; a sub-10ms import adds noise without payoff.

**Evidence (EXTERNAL_REFERENCE):** mini-swe-agent PR #749 (merged 2026-02-19) moved the `prompt_toolkit` import from module scope in `src/minisweagent/run/utilities/config.py` into the `prompt()` function, so only interactive subcommands pay its startup cost.

## Pattern: Use POSIX-shape paths for every user-visible string

**Context:** A `path.*` result is embedded in CLI output, prompts, audit findings, JSON payloads, dashboard rendering, log messages, or shell snippets the user or agent will run. Filesystem calls accept either separator; displayed strings must not vary by host.

**Approach:** Convert the path where each surface renders it. For example, `src/cli/paths.ts` (search: `function getCliCommand`) applies `.replace(/\\/g, "/")` to the CLI path. The same rule applies to audit findings in `src/cli/audit/check-agent-deny-runtime.ts` (search: `export function evidencePath`), prompts in `src/cli/prompt/compose-setup.ts` (search: `function displayTemplatePath`) and skill records in `src/cli/quality/skill-quality-content.ts` (search: `function relPosix`).

Use `posix.join` for POSIX sub-paths because `resolve()` can prepend a drive letter on Windows. See `src/cli/managed-setup-preview.ts` (search: `path: posix.join(agentProfile.skills_dir`). Keep native `join`, `resolve`, and `relative` on the filesystem side. A grep for `\\\\` in test output assertions, or for `path.relative` and `path.resolve` next to a `lines.push(...)`, lists candidate sites.

## Pattern: Model cross-platform PTY launches as pure spawn specs

**Context:** Terminal or runner integrations that must work on native Windows and POSIX shells.

**Approach:** Keep shell, args, and env selection in a pure helper that takes an explicit platform, keep Windows runner-path ranking in its own helper, test both branches with synthetic `win32`, `linux`, and `darwin` inputs, then finish with one real spawn on the current host. Linux and macOS behaviour stays pinned even when the live bug only shows on Windows. Anchors: `src/cli/server/terminal-spawn.ts` (search: `platform: NodeJS.Platform`) and (search: `export function pickWindowsRunnerPath`).

## Pattern: Summary surfaces should use cheap evidence and reserve full proofs for drill-ins

**Context:** Dashboard home cards, aggregate setup summaries, or any overview route that only needs to answer "is this mechanism installed?" rather than "does the full runtime proof pass right now?"

**Approach:** Split validation by intent. Let summary surfaces use the cheapest evidence that answers the summary question (file presence, cached facts, a downgraded evidence level). Let a detail view read more, but never let opening a page run the selected project's own code. Keep runtime probes behind an explicit opt-in. Test each level: one route-scoped test proving the summary path stays fast, and one proving the runtime check still exists where the user asks for it.

**In goat-flow:** Hook evidence has three levels.
- The dashboard's Home cards check only that the hook is present, and its per-agent audit details use static evidence: `src/cli/server/dashboard-audit-routes.ts` (search: `"present-only" : "static"`).
- Quality prompts generated in the dashboard also use static evidence: `src/cli/server/dashboard-quality-routes.ts` (search: `denyMechanismEvidenceLevel: "static"`).
- Only the CLI runs the project's hook, and only when the user adds `--trusted-target`: `docs/cli.md` (search: `Omit this flag for static inspection`).

## Pattern: Split guardrails by operational decision

**Context:** A safety hook grows policy categories with different risk profiles and self-test corpora.

**Approach:** Give an independently managed policy its own registry identity and fixed entrypoint while keeping parser and transport code shared. In goat-flow, `deny-git-mutations` owns native Git commit, publication, destructive operations and GitHub write policy; `deny-dangerous` retains destructive shell and secret-path protection. Both require the complete shared runtime, preserve the routed corpus and declare shared file ownership independently of registration ownership. Repairing a shared file can invalidate both hooks' installation and proof states. Architecture owns this contract; the earlier coverage-loss incident remains in `.goat-flow/learning-loop/footguns/deny-shell.md` (search: `Splitting a monolithic guardrail`). Implementation anchors: `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `Parse once per segment`) and `src/cli/server/hooks-registry.ts` (search: `deny-git-mutations`).

## Pattern: Asymmetric trust - set state from output, clear state from input

**Context:** A state machine classifies streaming PTY, WebSocket, or SSE output from a third-party TUI to track "is the producer blocked on user input". Chunk boundaries, redraws, and decorative glyphs are outside your control, so output-driven clearing makes the badge flicker, never appear, or stick.

**Approach:** Set the waiting state from output but clear it only from input-side or lifecycle signals: user keystrokes, dashboard sends, session exit, explicit termination. Output can prove "the runner is asking"; it cannot prove "the user answered", because spinner and status chunks are unbounded across runner versions. If the UI runs unattended for hours and out-of-band answers are common, add an inactivity timeout rather than trying to recover symmetric classification.

**Evidence (ACTUAL_MEASURED):** `src/dashboard/dashboard-terminal-connect.ts` (search: `Round-6 design: the awaitingInput badge is NEVER cleared by output`) and `test/unit/dashboard-terminal-launch/launch-flow-05.test.ts` (search: `badge persists across arbitrary output volume`) pin the trade-off; the five-round incident is in `.goat-flow/learning-loop/footguns/dashboard-terminal.md` (search: `Round-6 design: the awaitingInput badge is NEVER cleared by output`).

## Pattern: Two ceilings for an orchestrated long-lived resource

**Context:** A consumer loop (an agent loop, a WebSocket reader, a poller) operates against a resource that has its own cleanup: a container TTL, a `--rm` flag, a PTY idle timeout, kernel reaping. The resource ceiling protects the system, but nothing tells the consumer the resource is gone, so it keeps issuing operations that fail, no-op, or spend budget.

**Approach:** Give the consumer its own ceiling (`wall_time_limit_seconds`, `max_iterations`, `max_polls`) set strictly shorter than the resource TTL, with enough gap to write final state and exit through normal control flow. Introduce or tune a resource TTL and its consumer ceiling in the same commit so a grep for the TTL field returns both, and test the case where the consumer ceiling fires first. A refactor that "simplifies by removing the inner ceiling" is the failure this pattern exists to resist. The rule was ADR-029 from 2026-05-25 to 2026-10-11 and moved here because it is a reusable principle with no goat-flow incident behind it.

**Evidence (EXTERNAL_REFERENCE):** mini-swe-agent PR #832 (2026-05-20): a two-hour `container_timeout` reaped the container while the agent loop kept issuing `docker exec` calls, each paying an LM API charge before failing, and the fix added `wall_time_limit_seconds` inside the loop. Local surface: `src/cli/server/terminal.ts` (search: `pty.onExit`) emits one `exit` event when a PTY ends, and `DEFAULT_IDLE_TIMEOUT_MINUTES` in the same file is the resource ceiling. The incident shape is in `.goat-flow/learning-loop/footguns/cleanup-layering.md` (search: `Resource cleanup at one layer leaves the consumer loop running`).
