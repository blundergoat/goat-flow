/**
 * Run one sandboxed command and stop it at the first limit it reaches.
 *
 * Killing the first process inside the sandbox ends the rest, because they share one process namespace that closes with it.
 * Only the parser sees standard output. Standard error is counted in bytes and discarded.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

import type { SandboxCommand } from "./containment.js";
import type { ScanLimits } from "./contract.js";

const SAMPLE_MILLISECONDS = 250;
/** How often, and how many times, to check that a sandbox has paused before ending it anyway. */
const PAUSE_CHECK_MILLISECONDS = 5;
const PAUSE_CHECKS = 40;

/** Why a supervised command ended; every value except `exited` means goat-flow stopped it or could not start it. */
export type ScanEnding =
  | "exited"
  | "not-started"
  | "monitoring-failed"
  | "timed-out"
  | "cancelled"
  | "truncated"
  | "memory-limit"
  | "process-limit";

/**
 * Outcome of one supervised command.
 * Invariant: `stdout` is untrusted scanner text for the parser only and must never be printed or saved.
 */
export interface SupervisedOutcome {
  ending: ScanEnding;
  /** Null means the process closed without an exit status. Check `ending` for a cancellation or a limit. */
  exitCode: number | null;
  stdout: Buffer;
  stderrBytes: number;
}

/** One process as the kernel reports it. */
interface ProcessSample {
  parent: number;
  paused: boolean;
  residentBytes: number;
}

/**
 * Read one process from `/proc` to track the scan's workers and memory.
 * Error behavior: an unreadable process contributes no sample to this check.
 */
function readProcess(id: string): ProcessSample | null {
  try {
    const status = readFileSync(`/proc/${id}/status`, "utf8");
    // A process with no memory line is a kernel thread or has just ended, so it adds nothing to the total.
    const resident = /^VmRSS:\s+(\d+) kB$/mu.exec(status)?.[1] ?? "0";
    return {
      parent: Number(/^PPid:\s+(\d+)$/mu.exec(status)?.[1]),
      paused: /^State:\s+T/mu.test(status),
      residentBytes: Number(resident) * 1024,
    };
  } catch {
    // A short-lived worker can finish between listing and reading it. Skip this entry without interrupting the scan.
    return null;
  }
}

/**
 * Count the processes below one parent and add up their memory.
 *
 * Shared memory is counted once for each process, so the total can read high. That errs toward stopping a scan early.
 */
function sampleTree(root: number): { processes: number; memoryBytes: number } {
  const children = new Map<number, Array<[number, number]>>();
  // Rebuild parent links on each check because the scanner can start and finish workers during a run.
  for (const id of readdirSync("/proc")) {
    const sample = /^\d+$/u.test(id) ? readProcess(id) : null;
    // Only readable process entries can contribute to the sandbox totals.
    if (sample === null) continue;
    // Group workers under the process that started them so unrelated jobs stay out of the scan's limits.
    const siblings = children.get(sample.parent) ?? [];
    siblings.push([Number(id), sample.residentBytes]);
    children.set(sample.parent, siblings);
  }
  const total = { processes: 0, memoryBytes: 0 };
  const pending = [root];
  // Follow only descendants of this scan. A separate terminal's jobs do not count against it.
  for (let parent = pending.pop(); parent !== undefined;) {
    // Count each worker and its helpers against the same resource limits.
    for (const [id, residentBytes] of children.get(parent) ?? []) {
      total.processes += 1;
      total.memoryBytes += residentBytes;
      pending.push(id);
    }
    parent = pending.pop();
  }
  return total;
}

/** Name the first resource limit exceeded in this sample. Null lets the scan continue, including at the exact limit. */
function exceededResource(root: number, limits: ScanLimits): ScanEnding | null {
  const total = sampleTree(root);
  // If both limits are exceeded together, the user sees the process limit as the reason the scan stopped.
  if (total.processes > limits.processes) return "process-limit";
  // At exactly the memory ceiling the scan can still continue.
  return total.memoryBytes > limits.memoryBytes ? "memory-limit" : null;
}

/** Kill each process that one parent started directly. An unreadable process list leaves them running. */
function killChildren(parent: number): void {
  try {
    // The sandbox's first process is a direct child, and ending it ends the scanner and its workers.
    for (const id of readdirSync("/proc")) {
      if (/^\d+$/u.test(id) && readProcess(id)?.parent === parent)
        process.kill(Number(id), "SIGKILL");
    }
  } catch {
    // The host hid the process list, or the child ended first. The caller still ends the parent.
  }
}

/**
 * End a sandbox, even one that is still starting.
 *
 * Bubblewrap ties its inner process to the outer one late in startup. Killing only the outer one before then leaves the scanner running.
 * Pausing the outer process first means it cannot start an inner one after we look for it.
 *
 * @param child - the sandbox's outer process
 * @param checksLeft - how many more times to wait for the pause; at zero the sandbox is ended without it
 */
function endSandbox(child: ChildProcess, checksLeft = PAUSE_CHECKS): void {
  // A program that never started, or has already ended, leaves nothing to kill.
  if (child.pid === undefined || !child.kill("SIGSTOP")) return;
  // The pause takes effect a moment after the signal, and an inner process may still appear until it does.
  if (checksLeft > 0 && readProcess(String(child.pid))?.paused === false) {
    setTimeout(() => {
      endSandbox(child, checksLeft - 1);
    }, PAUSE_CHECK_MILLISECONDS);
    return;
  }
  killChildren(child.pid);
  child.kill("SIGKILL");
}

/**
 * Start one sandbox command and wait until it ends or reaches a limit.
 *
 * Memory and process counts are sampled four times a second, so a short overshoot is possible between samples.
 * Side effects: starts one process tree and stops only that tree.
 *
 * @param command - fixed program and arguments from the containment builder
 * @param limits - time, output, memory and process ceilings
 *
 * @param signal - aborts when the user interrupts the command; omit when nothing can cancel it
 * @returns how the command ended, its bounded output and the number of error bytes discarded
 */
export function superviseScan(
  command: SandboxCommand,
  limits: ScanLimits,
  signal?: AbortSignal,
): Promise<SupervisedOutcome> {
  return new Promise((resolve) => {
    // A separate group keeps a terminal's Ctrl-C from ending the sandbox before the cancellation is recorded.
    const child = spawn(command.program, command.argv, {
      cwd: "/",
      detached: true,
      env: {},
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let ending: ScanEnding = "exited";

    /** Record the first reason to stop and end the sandbox; later reasons describe the same shutdown. */
    const stop = (reason: ScanEnding): void => {
      // If the user presses Ctrl+C just before the timeout, keep the result marked as cancelled.
      if (ending !== "exited") return;
      ending = reason;
      // A stopped scan's output is never used. Closing it here means a process we could not find cannot keep the user waiting.
      child.stdout.destroy();
      child.stderr.destroy();
      endSandbox(child);
    };
    /** Stop because the user interrupted the command. */
    const cancel = (): void => {
      stop("cancelled");
    };
    const timer = setTimeout(() => {
      stop("timed-out");
    }, limits.wallClockSeconds * 1000);
    const sampler = setInterval(() => {
      // If the program failed to start or shutdown has begun, a sample cannot change the scan result.
      if (child.pid === undefined || ending !== "exited") return;
      try {
        const exceeded = exceededResource(child.pid, limits);
        // A limit violation ends the whole scan so partial output never reaches the parser as a finished report.
        if (exceeded !== null) stop(exceeded);
      } catch {
        // If the host denies access to the process list, stop the scan and report that resource use could not be measured.
        stop("monitoring-failed");
      }
    }, SAMPLE_MILLISECONDS);
    signal?.addEventListener("abort", cancel, { once: true });
    // A cancellation that arrived before the listener existed would otherwise be lost.
    if (signal?.aborted === true) cancel();

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      // Once the report grows past its limit, stop without retaining the excess or using a partial document.
      if (stdoutBytes > limits.stdoutBytes) stop("truncated");
      else chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.length;
      // Excess diagnostics can stop a scan even though their text is never stored in the result.
      if (stderrBytes > limits.stderrBytes) stop("truncated");
    });
    child.once("error", () => {
      stop("not-started");
    });
    child.once("close", (exitCode) => {
      clearTimeout(timer);
      clearInterval(sampler);
      signal?.removeEventListener("abort", cancel);
      resolve({
        ending,
        exitCode,
        stdout: Buffer.concat(chunks),
        stderrBytes,
      });
    });
  });
}
