/**
 * Public entry point for milestone timing, shared by the `goat-flow plans time` commands and the installed timing hook.
 *
 * Callers:
 * - `plans time select --current-session` keeps an existing choice on a retry. Explicit selection renews it and release removes it.
 * - The PreToolUse timing hook asks whether to remind the agent to start the clock before it works.
 * - Turning the timing hook off from the dashboard or CLI clears every saved selection.
 *
 * `scripts/generate-hook-runtime.mjs` bundles it into `workflow/hooks/` and `.goat-flow/hooks/`; the logic lives in `milestone-timing-advice.ts`.
 */
export {
  clearTimingSelections,
  preToolTimingAdvice,
  releaseTimingMilestone,
  selectTimingMilestone,
} from "./milestone-timing-advice.js";
