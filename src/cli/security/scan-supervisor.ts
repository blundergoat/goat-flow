/**
 * Run one sandboxed command and stop it at the first limit it reaches.
 *
 * Killing the sandbox ends every process inside it, because they share one process namespace that closes with its first process.
 * Only the parser sees standard output. Standard error is counted in bytes and discarded.
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

import type { SandboxCommand } from "./containment.js";
import type { ScanLimits } from "./contract.js";

const SAMPLE_MILLISECONDS = 250;

/** Why a supervised command ended; every value except `exited` means goat-flow stopped it or could not start it. */
export type ScanEnding =
  | "exited"
  | "not-started"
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
  exitCode: number | null;
  stdout: Buffer;
  stderrBytes: number;
}

/** One process as the kernel reports it. */
interface ProcessSample {
  parent: number;
  residentBytes: number;
}

/**
 * Read one process from `/proc`.
 * Error behavior: returns null for a process that ended while it was being read.
 */
function readProcess(id: string): ProcessSample | null {
  try {
    const status = readFileSync(`/proc/${id}/status`, "utf8");
    // A process with no memory line is a kernel thread or has just ended, so it adds nothing to the total.
    const resident = /^VmRSS:\s+(\d+) kB$/mu.exec(status)?.[1] ?? "0";
    return {
      parent: Number(/^PPid:\s+(\d+)$/mu.exec(status)?.[1]),
      residentBytes: Number(resident) * 1024,
    };
  } catch {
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
  for (const id of readdirSync("/proc")) {
    const sample = /^\d+$/u.test(id) ? readProcess(id) : null;
    if (sample === null) continue;
    const siblings = children.get(sample.parent) ?? [];
    siblings.push([Number(id), sample.residentBytes]);
    children.set(sample.parent, siblings);
  }
  const total = { processes: 0, memoryBytes: 0 };
  const pending = [root];
  for (let parent = pending.pop(); parent !== undefined;) {
    for (const [id, residentBytes] of children.get(parent) ?? []) {
      total.processes += 1;
      total.memoryBytes += residentBytes;
      pending.push(id);
    }
    parent = pending.pop();
  }
  return total;
}

/** Name the resource ceiling a running sandbox has crossed, or return null while it stays below both. */
function exceededResource(root: number, limits: ScanLimits): ScanEnding | null {
  const total = sampleTree(root);
  if (total.processes > limits.processes) return "process-limit";
  return total.memoryBytes > limits.memoryBytes ? "memory-limit" : null;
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
      if (ending !== "exited") return;
      ending = reason;
      child.kill("SIGKILL");
    };
    /** Stop because the user interrupted the command. */
    const cancel = (): void => {
      stop("cancelled");
    };
    const timer = setTimeout(() => {
      stop("timed-out");
    }, limits.wallClockSeconds * 1000);
    const sampler = setInterval(() => {
      const exceeded =
        child.pid === undefined ? null : exceededResource(child.pid, limits);
      if (exceeded !== null) stop(exceeded);
    }, SAMPLE_MILLISECONDS);
    signal?.addEventListener("abort", cancel, { once: true });
    // A cancellation that arrived before the listener existed would otherwise be lost.
    if (signal?.aborted === true) cancel();

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > limits.stdoutBytes) stop("truncated");
      else chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.length;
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
