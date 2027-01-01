/**
 * PTY-backed terminal session manager used by the dashboard.
 *
 * It validates runner and project inputs, spawns CLI sessions, and brokers WebSocket traffic.
 * Use when a user launches, reconnects to, or ends a runner from the Workspace UI.
 */
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import type { WebSocket } from "ws";
import type {
  SessionInfo,
  SessionStatus,
  CreateResponse,
  HealthResponse,
  Runner,
  TerminalAccessMode,
} from "./types.js";
import { decodeClientMessage } from "./decoders.js";
import { getAgentProfiles } from "../agents/registry.js";
import { validateProjectPath } from "./local-paths.js";
import {
  ensureQualityDraftStagingDirectory,
  startQualityDraftCapture,
  type QualityDraftCapture,
} from "./quality-draft-capture.js";

import { stagedQualityCaptureRoots } from "./terminal-reporting-profile.js";
import {
  buildTerminalSpawnSpec,
  chunkTerminalInput,
  clampDim,
  looksLikePromptSend,
  observeTerminalToolVersion,
  resolveCLIPath,
  sendMessage,
} from "./terminal-spawn.js";

export {
  buildTerminalSpawnSpec,
  chunkTerminalInput,
  pickWindowsRunnerPath,
} from "./terminal-spawn.js";

/** Shape of the optional node-pty module without making startup resolve the native package. */
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- because node-pty may be absent until a user opens a terminal
type NodePtyModule = typeof import("node-pty");
/** PTY process handle shape; kept lazy for the same optional native dependency boundary. */
// eslint-disable-next-line @typescript-eslint/consistent-type-imports -- because static type imports still require node-pty to resolve
type IPty = ReturnType<typeof import("node-pty").spawn>;

/** Maximum number of concurrent terminal sessions allowed.
 *  Single source of truth consumed by the dashboard API, client guards, and docs. */
export const MAX_SESSIONS = 10;
const DEFAULT_IDLE_TIMEOUT_MINUTES = 480; // Close abandoned terminals after one workday unless the operator sets a different limit.

const INITIAL_PROMPT_AFTER_OUTPUT_DELAY_MS = 150;
const INITIAL_PROMPT_FALLBACK_DELAY_MS = 5000;

const DETACH_BUFFER_LIMIT = 512 * 1024; // Drop the oldest chunks once the reconnect buffer passes this many UTF-16 code units.
// The reset comes first because the dropped text may have left a colour switched on.
const DETACH_GAP_NOTICE =
  "\x1b[0m\r\n[Older output was not kept while this terminal was disconnected. The newest output follows.]\r\n";

/** Internal session contract that keeps PTY resources and user-selected launch authority together. */
interface TerminalSession {
  id: string;
  status: SessionStatus;
  createdAt: string;
  /** Selected target project for code evidence and dashboard grouping. */
  projectPath: string;
  /** Actual PTY working directory where the runner was spawned. */
  cwd: string;
  /** Explicit target project path passed to the launched agent. */
  targetPath: string;
  runner: Runner;
  accessMode: TerminalAccessMode;
  /** Whether retry/reconnect must restore the dashboard-owned quality receipt channel. */
  captureQualityDrafts: boolean;
  /** Validated mode-selected report owner, or null when this launch did not declare one. */
  qualityReportProjectPath: string | null;
  lastInputAt: number;
  pty: IPty | null;
  ws: WebSocket | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  /** Buffered PTY output accumulated while no WebSocket is attached. */
  detachBuffer: string[];
  /** Total character count in detachBuffer (for limit enforcement). */
  detachBufferSize: number;
  /** True when a long disconnect dropped older output, so the replay must say so. */
  hasDetachGap: boolean;
  /** Staged-draft persistence pollers for enforced Claude reporting sessions (ADR-044). */
  qualityCaptures: QualityDraftCapture[];
}

type TerminalTraceEventKind = "terminal.send" | "prompt.send";

/** Redaction-ready input metadata emitted for terminal auditing without changing PTY delivery. */
export interface TerminalTraceEvent {
  eventKind: TerminalTraceEventKind;
  sessionId: string;
  projectPath: string;
  cwd: string;
  targetPath: string;
  runner: Runner;
  input: string;
  bytes: number;
}

/** Observer hook for terminal input traces; sink failures are isolated from session writes. */
type TerminalTraceSink = (event: TerminalTraceEvent) => void;

/**
 * Keep quality reports in the workspace or target the user selected for this terminal.
 *
 * @param requestedOwnerPath - destination from the launch request, omitted or empty when the user named none
 * @param validatedCwd - already-validated PTY working directory
 * @param validatedTarget - already-validated target project the agent was pointed at
 * @returns the matching project path, or null when the launch has no report destination
 * @throws {Error} when the named report owner is not a project this launch opened
 */
function resolveQualityReportOwner(
  requestedOwnerPath: string | undefined,
  validatedCwd: string,
  validatedTarget: string,
): string | null {
  // A terminal opened without a report owner has no destination to restore on retry.
  if (!requestedOwnerPath) return null;

  const canonicalOwner = realpathSync(validateProjectPath(requestedOwnerPath));
  const allowedReportOwner = [validatedCwd, validatedTarget].find(
    (rootPath) => realpathSync(rootPath) === canonicalOwner,
  );
  // A different owner could redirect a quality report into an unrelated project.
  if (!allowedReportOwner) {
    throw new Error(
      "Quality report owner must match the terminal workspace or selected target.",
    );
  }
  return allowedReportOwner;
}

/**
 * Create draft folders before granting write access so a fresh project can save the report.
 * A staging error stops the launch before the user can start a session that would lose its draft.
 *
 * @param session - reserved terminal whose capture settings will reflect the available draft folders
 * @param shouldCaptureQualityDrafts - whether the launch asked for staged draft capture at all
 * @param qualityReportProjectPath - the accepted report owner, or null when the launch named none
 * @returns folders to watch for new drafts, or an empty list when this launch runs without capture
 */
function prepareQualityDraftStaging(
  session: TerminalSession,
  shouldCaptureQualityDrafts: boolean,
  qualityReportProjectPath: string | null,
): string[] {
  const reportingCaptureRoots = stagedQualityCaptureRoots(
    session.runner,
    session.accessMode,
    shouldCaptureQualityDrafts,
    qualityReportProjectPath,
  );
  session.captureQualityDrafts = reportingCaptureRoots.length > 0;
  session.qualityReportProjectPath = qualityReportProjectPath;

  // Each capture root must exist on disk before Claude is given permission to write its one draft there.
  for (const captureRoot of reportingCaptureRoots) {
    ensureQualityDraftStagingDirectory(captureRoot);
  }
  return reportingCaptureRoots;
}

/**
 * Deliver a launch prompt once the terminal has had time to start.
 *
 * Typing it into the terminal avoids command-line length limits on long prompts.
 * Startup output postpones delivery briefly, but a fixed deadline keeps a chatty runner from delaying the prompt indefinitely.
 */
class InitialPromptDelivery {
  private readonly session: TerminalSession;
  private readonly initialInput: string | null;
  private hasSent = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private dueAt = 0;
  private readonly latestDueAt = Date.now() + INITIAL_PROMPT_FALLBACK_DELAY_MS;

  /**
   * Bind the delivery to one session and its prompt, starting the fallback deadline from this moment.
   *
   * @param session - the now-active session, read for its live PTY and terminated status
   * @param initialInput - text to send once, or null or empty for a terminal opened without a prompt
   */
  constructor(session: TerminalSession, initialInput: string | null) {
    this.session = session;
    this.initialInput = initialInput;
  }

  /**
   * Queue the prompt for delivery after `delayMs`, never later than the fixed fallback deadline.
   *
   * @param delayMs - requested delay, clamped so it can never push delivery past the fallback deadline
   * @param options - `reset: true` lets a fresh burst of runner output replace an earlier, sooner schedule
   * @returns nothing, even for a launch without a prompt or one that already received it
   */
  schedule(delayMs: number, { reset = false }: { reset?: boolean } = {}): void {
    // A plain terminal or an already delivered prompt needs no startup timer.
    if (!this.initialInput || this.hasSent) return;

    const now = Date.now();
    const boundedDelayMs = Math.max(
      0,
      Math.min(delayMs, this.latestDueAt - now),
    );
    const nextDueAt = now + boundedDelayMs;
    // Runner output can change the delivery time, but two live timers could send the same prompt twice.
    if (this.timer) {
      // Keep the earlier delivery unless fresh output signals that the runner is still starting.
      if (!reset && this.dueAt <= nextDueAt) return;
      clearTimeout(this.timer);
    }
    this.dueAt = nextDueAt;
    this.timer = setTimeout(() => {
      // The timeout has fired. Only a pending delivery needs clearTimeout.
      this.timer = null;
      this.dueAt = 0;
      this.send();
    }, boundedDelayMs);
  }

  /**
   * Drop any pending delivery, so a runner that exits first never has a prompt typed into its dead terminal.
   *
   * @returns nothing, even when no delivery is pending
   */
  cancel(): void {
    // A prompt that already went out has no pending delivery to withdraw.
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.dueAt = 0;
  }

  /**
   * Type the prompt into the PTY in chunks and mark it delivered.
   *
   * @returns nothing if the launch had no prompt, the runner stopped or the prompt already went out
   */
  private send(): void {
    // An empty launch opens an interactive terminal. Later output must never replay a prompt the user already sent.
    if (!this.initialInput || this.hasSent) return;

    const pty = this.session.pty;
    // Closing the terminal before the deadline cancels the pending input.
    if (this.session.status === "terminated" || !pty) return;
    this.hasSent = true;

    // Long prompts are split so no single write hits the PTY's own input limits.
    for (const chunk of chunkTerminalInput(this.initialInput)) {
      pty.write(chunk);
    }
    this.session.lastInputAt = Date.now();
  }
}

/**
 * Manage dashboard terminals from launch through cleanup.
 *
 * Workspace users can start a runner, reconnect to its output, send input or end the session.
 * Session details retain the selected access mode and report settings for retries.
 */
class TerminalManager {
  private sessions = new Map<string, TerminalSession>();
  private runnerPaths = new Map<Runner, string>();
  private nodePtyModule: NodePtyModule | null = null;
  private nodePtyAvailable: boolean | null = null;
  private startedAt = Date.now();
  private readonly idleTimeoutMs: number | null;
  private readonly traceSink: TerminalTraceSink | null;

  /** Discover installed runners and apply the server's idle timeout to new terminals. */
  constructor(idleTimeoutMinutes?: number, traceSink?: TerminalTraceSink) {
    // An omitted timeout uses the server default. An explicit zero keeps idle terminals open.
    const minutes = idleTimeoutMinutes ?? DEFAULT_IDLE_TIMEOUT_MINUTES;
    this.idleTimeoutMs = minutes === 0 ? null : minutes * 60 * 1000;
    // With tracing disabled, typing still reaches the runner without sending a copy to the trace handler.
    this.traceSink = traceSink ?? null;
    // Runners are resolved once, so a CLI installed after the server starts stays unavailable until restart.
    for (const profile of getAgentProfiles()) {
      const path = resolveCLIPath(profile.terminalBinary);
      // Only runners found at startup appear in the dashboard's available list.
      if (path) this.runnerPaths.set(profile.id, path);
    }
  }

  /**
   * Load native terminal support on the first health check or launch and reuse it across sessions.
   *
   * @throws {Error} when node-pty fails to load
   */
  private async loadNodePty(): Promise<NodePtyModule> {
    // Opening another terminal uses the same native module as the first one.
    if (this.nodePtyModule) return this.nodePtyModule;
    try {
      this.nodePtyModule = await import("node-pty");
      this.nodePtyAvailable = true;
      return this.nodePtyModule;
    } catch {
      // After a Node upgrade the native module may need a rebuild. Launch reports how to rebuild it and health marks terminals unavailable.
      this.nodePtyAvailable = false;
      throw new Error(
        "node-pty failed to load. Run: npm rebuild node-pty (requires C++ build tools)",
      );
    }
  }

  /**
   * Reserve a slot before starting the user's runner so rapid clicks on Launch count toward the session limit.
   * A failed launch releases its slot before the caller sees the error.
   *
   * @throws {Error} when all slots are taken or the reserved terminal fails to start
   */
  async create(
    prompt: string,
    projectPath: string,
    runner: Runner = "claude",
    options: {
      targetPath?: string;
      accessMode?: TerminalAccessMode;
      captureQualityDrafts?: boolean;
      qualityReportProjectPath?: string;
    } = {},
  ): Promise<CreateResponse> {
    const occupiedSlots = Array.from(this.sessions.values()).filter(
      (s) => s.status !== "terminated",
    ).length;
    // Starting terminals also occupy slots. The user must end a session before launching another at the limit.
    if (occupiedSlots >= MAX_SESSIONS) {
      throw new Error(
        `Maximum ${MAX_SESSIONS} concurrent sessions. Kill an existing session first.`,
      );
    }

    // Reserve before the first await so a second Launch click sees this terminal even while node-pty loads.
    const id = randomUUID();
    const session: TerminalSession = {
      id,
      status: "starting",
      createdAt: new Date().toISOString(),
      projectPath,
      cwd: projectPath,
      targetPath: projectPath,
      runner,
      // A launch without an explicit access mode starts with workspace access.
      accessMode: options.accessMode ?? "workspace",
      captureQualityDrafts: false,
      // The launch has no validated report destination or live connections until startup succeeds.
      qualityReportProjectPath: null,
      lastInputAt: Date.now(),
      pty: null,
      ws: null,
      idleTimer: null,
      detachBuffer: [],
      detachBufferSize: 0,
      hasDetachGap: false,
      qualityCaptures: [],
    };
    this.sessions.set(id, session);

    try {
      return await this.startReservedSession(
        session,
        prompt,
        projectPath,
        options,
      );
    } catch (err) {
      // A missing runner, for example, must leave the slot free for a retry after installation.
      this.releaseReservedSession(session);
      throw err;
    }
  }

  /**
   * Start the selected runner in its reserved slot and connect its output to the dashboard.
   * The caller frees the slot if validation or startup fails.
   *
   * @param session - the reserved session to launch and mutate to active
   * @param prompt - text to send after startup, empty when the user wants a plain terminal
   * @param projectPath - requested working directory, validated here before spawn
   * @param options - launch settings, with the workspace as the target when the user selects no other project
   * @returns the create response describing the now-active session
   * @throws {Error} when the runner's CLI is not found or the named report owner is not a project this launch opened
   */
  private async startReservedSession(
    session: TerminalSession,
    prompt: string,
    projectPath: string,
    options: {
      targetPath?: string;
      accessMode?: TerminalAccessMode;
      captureQualityDrafts?: boolean;
      qualityReportProjectPath?: string;
    },
  ): Promise<CreateResponse> {
    const { id, runner } = session;
    const cliPath = this.runnerPaths.get(runner);
    // When the selected CLI is missing, tell the user to install it and let create() release the slot.
    if (!cliPath) {
      console.warn(
        `[terminal] Runner "${runner}" not found. Available: ${[...this.runnerPaths.keys()].join(", ")}`,
      );
      throw new Error(`${runner} CLI not found. Install it first.`);
    }

    const validatedCwd = validateProjectPath(projectPath);
    // Opening a workspace without a separate target keeps the runner focused on that workspace.
    const validatedTarget = validateProjectPath(
      options.targetPath || validatedCwd,
    );
    // A supplied owner must remain one of the projects the user deliberately launched.
    const qualityReportProjectPath = resolveQualityReportOwner(
      options.qualityReportProjectPath,
      validatedCwd,
      validatedTarget,
    );
    // Only prompted launches need the runner version. Check it while draft capture starts up.
    const toolVersionProbe =
      prompt.length > 0
        ? observeTerminalToolVersion(cliPath)
        : Promise.resolve(null);
    // Create the staging folder before requesting permission to write to a new target's .goat-flow/logs.
    const reportingCaptureRoots = prepareQualityDraftStaging(
      session,
      options.captureQualityDrafts === true,
      qualityReportProjectPath,
    );
    const nodePty = await this.loadNodePty();
    const toolVersion = await toolVersionProbe;

    const spawnSpec = buildTerminalSpawnSpec(
      runner,
      cliPath,
      prompt,
      process.env,
      process.platform,
      {
        accessMode: session.accessMode,
        toolVersion,
        projectPath: validatedCwd,
        targetPath: validatedTarget,
        ...(qualityReportProjectPath ? { qualityReportProjectPath } : {}),
      },
    );

    console.log(
      `[terminal] Starting ${runner} session in ${validatedCwd} for target ${validatedTarget}`,
    );
    const pty = nodePty.spawn(spawnSpec.shell, spawnSpec.args, {
      name: "xterm-256color",
      cols: 80,
      rows: 24,
      cwd: validatedCwd,
      env: spawnSpec.env,
    });

    this.rejectCancelledStartup(session, pty);

    // Once the runner starts, the dashboard can show the validated workspace and target instead of the requested paths.
    session.status = "active";
    session.projectPath = validatedTarget;
    session.cwd = validatedCwd;
    session.targetPath = validatedTarget;
    session.pty = pty;
    session.lastInputAt = Date.now();
    // One poller per staged root, so every destination the user's mode asked for is actually watched for a draft.
    for (const captureRoot of reportingCaptureRoots) {
      session.qualityCaptures.push(
        startQualityDraftCapture({ projectRoot: captureRoot }),
      );
    }

    const promptDelivery = new InitialPromptDelivery(
      session,
      spawnSpec.initialInput,
    );
    this.wireSessionPtyEvents(session, pty, promptDelivery);
    this.resetIdleTimer(session);
    promptDelivery.schedule(INITIAL_PROMPT_FALLBACK_DELAY_MS);

    return {
      id,
      status: session.status,
      wsUrl: `/ws/terminal/${id}`,
    };
  }

  /**
   * Stop a runner that finished starting after the user closed its terminal.
   * Closing a tab just after Launch can remove the reservation while node-pty is still loading.
   *
   * @param session - the reservation being launched, checked against the live session map
   * @param pty - the PTY just spawned, killed when the reservation is already gone
   * @returns nothing if the session still owns its slot
   * @throws {Error} when the user cancelled during startup, after attempting to stop the runner
   */
  private rejectCancelledStartup(session: TerminalSession, pty: IPty): void {
    // Still the live session for this id, so the launch may carry on.
    if (
      this.sessions.get(session.id) === session &&
      session.status !== "terminated"
    ) {
      return;
    }

    try {
      pty.kill();
    } catch {
      // The runner may have exited while the user closed the tab. Report the cancellation once below.
    }
    this.sessions.delete(session.id);
    throw new Error("Terminal session was cancelled during startup");
  }

  /**
   * Stream output to the attached browser, save scrollback during a disconnect and cancel pending input when the runner exits.
   *
   * @param session - terminal to update, with a null socket while the browser is detached
   * @param pty - the freshly spawned PTY whose data and exit events are subscribed to
   * @param promptDelivery - the pending launch prompt, retimed on output and cancelled on exit
   * @returns nothing, with listeners active for the life of the runner
   */
  private wireSessionPtyEvents(
    session: TerminalSession,
    pty: IPty,
    promptDelivery: InitialPromptDelivery,
  ): void {
    pty.onData((data: string) => {
      promptDelivery.schedule(INITIAL_PROMPT_AFTER_OUTPUT_DELAY_MS, {
        reset: true,
      });
      // Live output keeps an attached terminal active. Output alone cannot keep a disconnected session alive.
      if (session.ws) {
        this.resetIdleTimer(session);
        sendMessage(session.ws, { type: "output", data });
      } else {
        this.bufferDetachedOutput(session, data);
      }
    });

    pty.onExit(({ exitCode, signal }) => {
      session.status = "terminated";
      this.disposeQualityCaptures(session);
      promptDelivery.cancel();
      // Tell the attached browser the runner exited so the UI can reflect it.
      if (session.ws) {
        sendMessage(session.ws, {
          type: "exit",
          code: exitCode,
          // Without a reported signal, the dashboard has only the exit code to explain why the runner stopped.
          signal: signal?.toString() ?? null,
        });
      }
      this.clearIdleTimer(session);
    });
  }

  /**
   * Save one chunk for the next reconnect. The newest output carries the result, so a full buffer drops its oldest chunks.
   *
   * @param session - session with no browser attached
   * @param data - chunk the runner just printed; always kept, even when it alone passes the limit
   */
  private bufferDetachedOutput(session: TerminalSession, data: string): void {
    session.detachBuffer.push(data);
    session.detachBufferSize += data.length;
    let dropped = 0;
    while (
      session.detachBufferSize > DETACH_BUFFER_LIMIT &&
      dropped < session.detachBuffer.length - 1
    ) {
      session.detachBufferSize -= session.detachBuffer[dropped]?.length ?? 0;
      dropped += 1;
    }
    if (dropped === 0) return;
    session.detachBuffer.splice(0, dropped);
    session.hasDetachGap = true;
  }

  /**
   * Free the terminal slot after a failed launch, even if stopping the runner also fails.
   * The server warns about cleanup separately so the user still gets the original launch error.
   *
   * @param session - reservation to release, with no PTY if startup failed before spawning the runner
   * @returns nothing once the user can reuse the slot
   */
  private releaseReservedSession(session: TerminalSession): void {
    this.clearIdleTimer(session);
    this.disposeQualityCaptures(session);
    // A failure after spawn can leave a running process behind an unsuccessful launch.
    if (session.pty) {
      try {
        session.pty.kill();
      } catch (error) {
        // The runner can exit during startup cleanup. Warn the operator and still free the user's slot.
        process.emitWarning(
          error instanceof Error ? error : new Error(String(error)),
          "GoatFlowTerminalCleanupWarning",
        );
      }
    }
    this.sessions.delete(session.id);
  }

  /**
   * Connect a browser to an existing runner and replay output saved during a disconnect.
   * Closing the connection leaves the runner available for a later reconnect.
   */
  attachWebSocket(id: string, socket: WebSocket): void {
    const session = this.sessions.get(id);
    // A stale tab can request a session that has since ended. Explain why the connection cannot reopen.
    if (!session || session.status === "terminated") {
      sendMessage(socket, {
        type: "error",
        message: "Session not found or already terminated",
      });
      socket.close();
      return;
    }

    // Reconnecting transfers live output to this browser without restarting the runner.
    if (session.ws) {
      try {
        session.ws.close();
      } catch {
        // Refreshing the tab can close the old connection first. The new tab can still attach.
      }
    }

    session.ws = socket;
    this.replayDetachBuffer(session, socket);

    socket.on("message", (raw: Buffer | string) => {
      this.handleClientMessage(session, socket, raw);
    });

    // WebSocket close means browser detach. The runner stays available for a reconnect.
    socket.on("close", () => {
      // A delayed close from the previous tab must leave the new tab connected.
      if (session.ws === socket) {
        session.ws = null;
      }
    });
  }

  /**
   * Restore the visible scrollback after a reconnect, then release the saved output.
   * If older output was dropped, say so first so the user does not read the replay as complete.
   *
   * @param session - terminal session holding the detach buffer
   * @param socket - freshly attached browser WebSocket to replay into
   */
  private replayDetachBuffer(
    session: TerminalSession,
    socket: WebSocket,
  ): void {
    // A first connection or quiet disconnect has no saved output to replay.
    if (session.detachBuffer.length === 0) return;
    if (session.hasDetachGap)
      sendMessage(socket, { type: "output", data: DETACH_GAP_NOTICE });
    // Replay chunks in arrival order so the user sees the same sequence the runner printed.
    for (const chunk of session.detachBuffer) {
      sendMessage(socket, { type: "output", data: chunk });
    }
    session.detachBuffer = [];
    session.detachBufferSize = 0;
    session.hasDetachGap = false;
  }

  /**
   * Forward typing to the runner, limit resize requests to supported dimensions and send malformed message errors back to the browser.
   *
   * @param session - terminal session that owns the PTY the message targets
   * @param socket - browser WebSocket the payload arrived on
   * @param raw - wire payload as received (Buffer or string)
   */
  private handleClientMessage(
    session: TerminalSession,
    socket: WebSocket,
    raw: Buffer | string,
  ): void {
    const text = typeof raw === "string" ? raw : raw.toString("utf-8");
    const decoded = decodeClientMessage(text);
    // An invalid input or resize request gets an error without sending anything to the runner.
    if (!decoded.ok) {
      sendMessage(socket, {
        type: "error",
        message: `${decoded.path}: ${decoded.error}`,
      });
      return;
    }
    const msg = decoded.value;

    // Typing or pasting keeps the session open. Resizing alone does not reset the idle timeout.
    if (msg.type === "input") {
      session.lastInputAt = Date.now();
      this.resetIdleTimer(session);
      this.traceTerminalInput(session, "terminal.send", msg.data);
      // A bracketed paste also appears as a possible prompt in the trace.
      if (looksLikePromptSend(msg.data)) {
        this.traceTerminalInput(session, "prompt.send", msg.data);
      }
      session.pty?.write(msg.data);
      return;
    }
    session.pty?.resize(
      clampDim(msg.cols, 500, 80),
      clampDim(msg.rows, 200, 24),
    );
  }

  /** Look up one terminal for the dashboard, including an exited runner still tracked by the server. */
  get(id: string): SessionInfo | null {
    const session = this.sessions.get(id);
    // A removed session has no details for the dashboard to display.
    if (!session) return null;
    return this.toSessionInfo(session);
  }

  /** Terminate a terminal session by ID. */
  kill(id: string): boolean {
    const session = this.sessions.get(id);
    // Closing the same terminal twice leaves nothing for the second request to stop.
    if (!session) return false;
    this.killSession(session);
    return true;
  }

  /** List starting and active terminals for Workspace. An empty list means there are no open sessions. */
  list(): SessionInfo[] {
    return Array.from(this.sessions.values())
      .filter((s) => s.status !== "terminated")
      .map((s) => this.toSessionInfo(s));
  }

  /** Report the installed runners, active session count and terminal availability for the dashboard health check. */
  async health(): Promise<HealthResponse> {
    // A health check can run before anyone opens a terminal, when native support is still unknown.
    if (this.nodePtyAvailable === null) {
      try {
        await this.loadNodePty();
      } catch {
        // A missing native build already set availability to false. The dashboard can still show the rest of the health report.
      }
    }
    const platform = process.platform;
    const platformHint =
      platform === "linux" || platform === "darwin" || platform === "win32"
        ? platform
        : undefined;
    return {
      uptime: Math.floor((Date.now() - this.startedAt) / 1000),
      activeSessions: Array.from(this.sessions.values()).filter(
        (s) => s.status === "active",
      ).length,
      // The dashboard offers terminal support only after the native module loads successfully.
      nodePtyAvailable: this.nodePtyAvailable ?? false,
      availableRunners: Array.from(this.runnerPaths.keys()),
      platformHint,
      // A zero in the health response tells the caller that idle sessions stay open.
      idleTimeoutMinutes:
        this.idleTimeoutMs === null
          ? 0
          : Math.round(this.idleTimeoutMs / 60000),
    };
  }

  /** Shut down every tracked session and notify attached clients. */
  shutdown(): void {
    // Shutdown also ends detached terminals that have no browser left to close them.
    for (const session of this.sessions.values()) {
      // Give connected tabs a shutdown notice before their sockets close.
      if (session.ws) {
        sendMessage(session.ws, { type: "shutdown" });
      }
      this.killSession(session);
    }
  }

  /** Release a terminal's slot and connections when the user ends it or its idle time runs out. */
  private killSession(session: TerminalSession): void {
    this.clearIdleTimer(session);
    // Ending a session during Launch marks it cancelled so startup can stop the runner as soon as it appears.
    if (session.status !== "terminated") {
      session.status = "terminated";
      // A running terminal releases its draft captures on exit. A pending launch needs direct cleanup below.
      if (session.pty) {
        try {
          session.pty.kill();
        } catch {
          // The runner may exit just as the user ends the session. Continue closing the tab's connection.
        }
      } else {
        // No runner exists, so no process can create another staged draft.
        this.disposeQualityCaptures(session);
      }
    }
    // A detached session has no browser connection left to close.
    if (session.ws) {
      try {
        session.ws.close();
      } catch {
        // The tab may have disconnected during shutdown. Forget its connection so the session can still be removed.
      }
      session.ws = null;
    }
    this.sessions.delete(session.id);
  }

  /** Send input and session details to the optional trace handler. A failed trace still lets the user type. */
  private traceTerminalInput(
    session: TerminalSession,
    eventKind: TerminalTraceEventKind,
    input: string,
  ): void {
    try {
      this.traceSink?.({
        eventKind,
        sessionId: session.id,
        projectPath: session.projectPath,
        cwd: session.cwd,
        targetPath: session.targetPath,
        runner: session.runner,
        input,
        bytes: Buffer.byteLength(input, "utf-8"),
      });
    } catch {
      // A trace handler can throw while recording a paste. Keep the input flowing without logging the user's text again.
    }
  }

  /** Restart the idle countdown on activity so a previous deadline cannot close a busy terminal. */
  private resetIdleTimer(session: TerminalSession): void {
    this.clearIdleTimer(session);
    // With the timeout disabled, an idle terminal stays open until the runner exits or the user or server ends it.
    if (this.idleTimeoutMs === null) return;
    const timeoutMs = this.idleTimeoutMs;
    const totalIdleMinutes = Math.round(timeoutMs / 60000);
    const hours = Math.floor(totalIdleMinutes / 60);
    const minutes = totalIdleMinutes % 60;
    const label =
      hours > 0 && minutes > 0
        ? `${hours}h ${minutes} min`
        : hours > 0
          ? `${hours}h`
          : `${totalIdleMinutes} min`;
    session.idleTimer = setTimeout(() => {
      // An attached tab can display the reason for closing. Detached terminals still expire.
      if (session.ws) {
        sendMessage(session.ws, {
          type: "error",
          message: `Session killed: idle timeout (${label})`,
        });
      }
      this.killSession(session);
    }, timeoutMs);
  }

  /** Release this session's holds on report folders so the last user of each folder stops its draft watcher. */
  private disposeQualityCaptures(session: TerminalSession): void {
    // Each report folder has its own watcher, which another open terminal may still need.
    for (const capture of session.qualityCaptures) {
      try {
        capture.dispose();
      } catch {
        // Closing the last terminal can fail while finalizing a pending draft. Keep releasing the other folders.
        continue;
      }
    }
    session.qualityCaptures = [];
  }

  /** Cancel the previous deadline before rescheduling or ending a terminal. */
  private clearIdleTimer(session: TerminalSession): void {
    // A launch that failed before activation may never have started a countdown.
    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
      session.idleTimer = null;
    }
  }

  /** Convert an internal session record into its public response shape. */
  private toSessionInfo(session: TerminalSession): SessionInfo {
    return {
      id: session.id,
      status: session.status,
      createdAt: session.createdAt,
      projectPath: session.projectPath,
      cwd: session.cwd,
      targetPath: session.targetPath,
      runner: session.runner,
      accessMode: session.accessMode,
      captureQualityDrafts: session.captureQualityDrafts,
      qualityReportProjectPath: session.qualityReportProjectPath,
      lastInputAt: session.lastInputAt,
    };
  }
}

export { TerminalManager, resolveCLIPath, validateProjectPath };
