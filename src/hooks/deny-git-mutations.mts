#!/usr/bin/env node
/** Decide deny-git-mutations policy natively; the launcher has already honored the saved policy choice. */
import { readFileSync } from "node:fs";
import { isatty } from "node:tty";

/** Remain independent of the runtime modules even when installation is incomplete. */
function startupProviderKeys(payload: string): string[] {
  try {
    const parsed: unknown = JSON.parse(payload);
    return parsed && typeof parsed === "object" ? Object.keys(parsed) : [];
  } catch {
    return ["toolName", "tool_name", "toolCall"].filter((key) =>
      payload.includes(`"${key}"`),
    );
  }
}

/** Preserve the provider's refusal protocol even when the policy modules cannot load. */
function reportStartupUnavailable(): number {
  const reason =
    "Policy hook unavailable: deny-git-mutations.mjs cannot start: required policy runtime is unavailable. Request refused. Do not retry. Ask the user to run `goat-flow hooks list . --format text` in their own terminal, from the project root, to see repair options.";
  let payload = "";
  // Check and self-test arguments own their input; a broken self-test must not wait for stdin.
  if (
    !process.argv
      .slice(2)
      .some((argument) => /^--(?:check|self-test)(?:=|$)/u.test(argument)) &&
    !isatty(0)
  ) {
    try {
      payload = readFileSync(0, "utf8");
    } catch {
      // Unreadable input cannot establish a JSON provider, so keep the stderr refusal below.
    }
  }
  const keys = startupProviderKeys(payload);
  if (keys.includes("toolName") && !keys.includes("tool_name")) {
    process.stdout.write(
      JSON.stringify({
        permissionDecision: "deny",
        permissionDecisionReason: reason,
      }) + "\n",
    );
    return 0;
  }
  if (keys.includes("toolCall")) {
    process.stdout.write(JSON.stringify({ decision: "deny", reason }) + "\n");
    return 0;
  }
  process.stderr.write(reason + "\n");
  return 2;
}

try {
  const { runPolicyEntrypoint } = await import("./policy-evaluation.mjs");
  const { runPolicySelfTest } = await import("./policy-corpus.mjs");
  process.exitCode = await runPolicyEntrypoint(
    "deny-git-mutations",
    runPolicySelfTest,
  );
} catch {
  process.exitCode = reportStartupUnavailable();
}
