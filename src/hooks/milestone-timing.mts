/**
 * Entry point for the session-bound milestone timing hook.
 *
 * Reads one agent event from stdin and prints a clock reminder, or nothing, which the launcher passes to the agent as context.
 * It never blocks or allows a tool call.
 */
import { preToolTimingAdvice } from "./milestone-timing-state.mjs";

const MAX_EVENT_BYTES = 1024 * 1024;
/**
 * Read one bounded lifecycle event and emit a reminder only when the bound session needs one.
 *
 * @returns nothing after writing the reminder or declining an unsupported or oversized event
 * @throws when provider input cannot be read or parsed; the entry point discards that failure
 */
async function main(): Promise<void> {
  const provider = process.env.GOAT_FLOW_HOOK_PROVIDER;
  const root = process.argv[2] === "--root" ? process.argv[3] : undefined;
  // Without a project root or a supported agent there is no session to remind, so nothing is printed.
  if (
    !root ||
    (provider !== "claude" &&
      provider !== "codex" &&
      provider !== "antigravity")
  )
    return;
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    // An oversized event is left unparsed and gets no reminder.
    if (bytes > MAX_EVENT_BYTES) return;
    chunks.push(buffer);
  }
  const advice = preToolTimingAdvice(
    root,
    provider,
    JSON.parse(Buffer.concat(chunks).toString("utf8")),
  );
  if (advice) process.stdout.write(advice);
}
// Malformed host input cannot change the user's permission decision.
await main().catch(() => {});
