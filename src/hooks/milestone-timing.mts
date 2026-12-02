/** Read one native event and return plain advice to the registered, context-only launcher. */
import { preToolTimingAdvice } from "./milestone-timing-state.mjs";

const MAX_EVENT_BYTES = 1024 * 1024;
async function main(): Promise<void> {
  const provider = process.env.GOAT_FLOW_HOOK_PROVIDER;
  const root = process.argv[2] === "--root" ? process.argv[3] : undefined;
  if (!root || (provider !== "claude" && provider !== "codex")) return;
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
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
