/**
 * Connect discovery, project browsing, Plans, Hooks and Setup controls to shared dashboard state.
 *
 * Hook actions refresh every affected row and keep refusals or partial-write recovery visible in the Hooks panel.
 * Project upgrades and standalone hook changes use separate reviews. Neither survives leaving the selected project.
 */

/**
 * Confirm a hook toggle before disabling a guarded safety surface.
 * Use when the user clicks a hook switch that would remove protection.
 *
 * @param hook - hook row being toggled; missing confirm metadata means no dialog is required
 *
 * @param shouldEnable - next desired state; `false` means the user may be removing protection
 * @returns whether the toggle may continue; `false` means the hook row stays unchanged
 */
function dashboardConfirmHookToggle(
  hook: HookState,
  shouldEnable: boolean,
): boolean {
  // Only disabling a hook marked for confirmation opens the warning dialog; enabling or unguarded toggles continue directly.
  if (shouldEnable || !hook.requiresConfirmDialog) return true;
  return window.confirm(
    `Disabling ${hook.name} removes the guardrail. Continue?`,
  );
}

/** Clear the previous action's message and file list together so a new error cannot inherit unrelated paths. */
function dashboardClearHookFeedback(ctx: DashboardAppContext): void {
  ctx.hooksError = "";
  ctx.hooksChangedPaths = [];
  ctx.upgradeResult = "";
}

/**
 * Clear hook state when navigation changes which project visit owns the screen.
 * Outstanding server work may finish, but its response cannot change this new visit.
 *
 * @param ctx - live dashboard state whose Hooks controls and request generations are reset
 */
function dashboardResetHookVisit(ctx: DashboardAppContext): void {
  ctx.hooksVisitGeneration = Number(ctx.hooksVisitGeneration) + 1;
  ctx.hooksActionGeneration = Number(ctx.hooksActionGeneration) + 1;
  ctx.hooksLoadGeneration = Number(ctx.hooksLoadGeneration) + 1;
  ctx.hookSavingId = null;
  ctx.hooksLoading = false;
  ctx.upgradeReview = null;
  ctx.hooksReplacement = null;
  dashboardClearHookFeedback(ctx);
  ctx.hooksState = [];
}

/** Keep a response tied to the project visit that started it, including a leave-and-return to the same project. */
function dashboardHookVisitIsCurrent(
  ctx: DashboardAppContext,
  projectPath: string,
  visitGeneration: number,
): boolean {
  return (
    ctx.projectPath === projectPath &&
    ctx.hooksVisitGeneration === visitGeneration
  );
}

/** Keep the failure detail readable in the Hooks banner, including non-Error values thrown while reading a response. */
function dashboardHookRequestFailureMessage(error: unknown): string {
  // Fetch and JSON errors carry a message; an unexpected thrown value still needs visible diagnostic text.
  return error instanceof Error ? error.message : String(error);
}

/**
 * Refresh the selected project's hook rows, optionally retaining a failed write's recovery message.
 * Error recovery: reports read failures in the Hooks banner; only the latest read for this visit can replace rows or stop loading.
 *
 * @param ctx - dashboard state for the selected project
 *
 * @param shouldPreserveError - true after a partial write; false lets a deliberate refresh clear the previous error
 * @returns nothing; stale replies are ignored and a failed read leaves an error in the Hooks panel
 * @throws never; a failed read is shown in the Hooks banner
 */
async function dashboardLoadHookStates(
  ctx: DashboardAppContext,
  shouldPreserveError = false,
): Promise<void> {
  const projectPath = ctx.projectPath;
  const visitGeneration = ctx.hooksVisitGeneration;
  const loadGeneration = ++ctx.hooksLoadGeneration;
  ctx.hooksLoading = true;
  // A partial apply needs fresh rows without erasing the explanation of what failed.
  if (!shouldPreserveError) dashboardClearHookFeedback(ctx);
  /** Only the latest read in this visit may replace visible rows or end its loading state. */
  const isCurrent = (): boolean =>
    dashboardHookVisitIsCurrent(ctx, projectPath, visitGeneration) &&
    ctx.hooksLoadGeneration === loadGeneration;
  try {
    const response = await dashboardFetch(
      `/api/hooks?path=${encodeURIComponent(projectPath)}`,
    );
    const payload = readRecord(await response.json(), "Hooks response");
    // A later visit or refresh already owns the screen, even if this older request reports an error.
    if (!isCurrent()) return;
    const error = readErrorMessage(payload);
    // Missing rows cannot establish current hook state after a project switch or partial write.
    if (!response.ok || error || !Array.isArray(payload.hooks))
      throw new Error(error || "Hook state could not be loaded.");
    ctx.hooksState = payload.hooks as HookState[];
  } catch (error) {
    // Losing the dashboard connection during refresh leaves the current visit without trusted rows.
    if (!isCurrent()) return;
    ctx.hooksState = [];
    const message = dashboardHookRequestFailureMessage(error);
    ctx.hooksError = shouldPreserveError
      ? `${ctx.hooksError} Refresh failed: ${message}`
      : message;
  } finally {
    // An older read must not stop the loading indicator for a newer visit.
    if (isCurrent()) ctx.hooksLoading = false;
  }
}

/** Reject the whole list if any file lacks the path, affected hooks or reason the user needs to review an overwrite. */
function dashboardReadHookConflicts(
  candidates: unknown[],
): HookReplacementFile[] | null {
  const conflicts: HookReplacementFile[] = [];
  for (const candidate of candidates) {
    if (!isRecord(candidate)) return null;
    const { path, hookIds, reason } = candidate;
    if (
      typeof path !== "string" ||
      !path ||
      !Array.isArray(hookIds) ||
      !hookIds.every((hookId: unknown) => typeof hookId === "string") ||
      (reason !== "diverged" && reason !== "unclassified")
    )
      return null;
    conflicts.push({ path, hookIds, reason });
  }
  return conflicts;
}

/**
 * Separate files Sync would overwrite from retired scripts it would keep.
 *
 * @returns empty lists when only policy consent may be needed, or null when an incomplete replacement list prevents review
 */
function dashboardReadHookReplacement(
  payload: Record<string, unknown>,
): Pick<HookReplacementReview, "conflicts" | "retainedRuntimePaths"> | null {
  const retainedRuntimePaths: string[] = [];
  if (payload.replacementAvailable !== true)
    return { conflicts: [], retainedRuntimePaths };
  if (
    !Array.isArray(payload.conflicts) ||
    typeof payload.confirmationIdentity !== "string" ||
    !/^[a-f0-9]{64}$/u.test(payload.confirmationIdentity)
  )
    return null;
  const conflicts = dashboardReadHookConflicts(payload.conflicts);
  if (!conflicts) return null;
  if (payload.retainedRuntimePaths !== undefined) {
    if (!Array.isArray(payload.retainedRuntimePaths)) return null;
    for (const path of payload.retainedRuntimePaths) {
      if (typeof path !== "string" || !path) return null;
      // A file cannot be promised as both kept and overwritten. Withhold the entire review if those lists disagree.
      if (conflicts.some((file) => file.path === path)) return null;
      retainedRuntimePaths.push(path);
    }
  }
  if (!conflicts.length && !retainedRuntimePaths.length) return null;
  return { conflicts, retainedRuntimePaths };
}

/**
 * Read the policy comparison before opening the user's migration review.
 *
 * @returns complete choices and affected files, or null when no review exists or incomplete evidence prevents informed consent
 */
function dashboardReadHookPolicyReview(
  payload: Record<string, unknown>,
): HookPolicyReview | null {
  // Ordinary replacement errors have no policy decision; malformed identities cannot authorize either decision.
  if (
    !isRecord(payload.policyReview) ||
    typeof payload.confirmationIdentity !== "string" ||
    !/^[a-f0-9]{64}$/u.test(payload.confirmationIdentity)
  )
    return null;
  const review = payload.policyReview;
  // Incomplete review data keeps the server's refusal visible and offers no policy approval.
  if (!isRecord(review.original) || !isRecord(review.requested)) return null;
  const original = review.original;
  const requested = review.requested;
  // Both switches must be explicit because GitHub protection moves between them during this upgrade.
  for (const choices of [original, requested]) {
    // A missing switch would hide part of the before/after comparison, so do not offer policy approval.
    if (
      typeof choices["deny-dangerous"] !== "boolean" ||
      typeof choices["deny-git-mutations"] !== "boolean"
    )
      return null;
  }
  // An empty or partial file list cannot explain which policy files the user is accepting.
  if (
    !Array.isArray(review.paths) ||
    review.paths.length === 0 ||
    !review.paths.every(
      (path: unknown) => typeof path === "string" && path.length > 0,
    )
  )
    return null;
  return { original, requested, paths: review.paths } as HookPolicyReview; // The switch maps and nonempty paths were validated above.
}

/**
 * Keep a refused or partial hook change visible and offer only a complete, current replacement review.
 *
 * @param ctx - live Hooks state receiving the error and any changed-file list
 * @param payload - server failure envelope; absent review evidence leaves replacement unavailable
 *
 * @param request - project visit and explicit action that produced this response
 * @param isCurrent - whether delayed focus still belongs to this response
 *
 * @returns nothing; partial writes refresh rows while preserving their recovery message
 */
async function dashboardShowHookActionFailure(
  ctx: DashboardAppContext,
  payload: Record<string, unknown>,
  request: Pick<
    HookReplacementReview,
    "projectPath" | "visitGeneration" | "requestGeneration" | "action"
  >,
  isCurrent: () => boolean,
): Promise<void> {
  // A failure without usable server text still needs a visible Hooks banner.
  const errorMessage = readErrorMessage(payload) || "Hook change failed.";
  ctx.hooksError = errorMessage;
  // Inspection commands must remain visible after the page refreshes; absent or empty guidance leaves the original error intact.
  if (typeof payload.recovery === "string" && payload.recovery.trim()) {
    ctx.hooksError = `${errorMessage}\n${payload.recovery.trim()}`;
  }
  const replacement = dashboardReadHookReplacement(payload);
  if (!replacement) return;
  const { conflicts, retainedRuntimePaths } = replacement;
  const policyReview = dashboardReadHookPolicyReview(payload);
  // A partial policy explanation cannot be reduced to a file-only approval, even if replacement evidence is complete.
  if (payload.policyReview && !policyReview) return;
  // Complete server evidence permits a separate decision, with Cancel focused before the destructive action.
  if (conflicts.length > 0 || retainedRuntimePaths.length > 0 || policyReview) {
    ctx.hooksReplacement = {
      ...request,
      confirmationIdentity: payload.confirmationIdentity as string,
      conflicts,
      retainedRuntimePaths,
      policyReview,
      hasAcceptedPolicyChange: false,
      hasAcceptedReplacement: false,
    };
    ctx.$nextTick(() => {
      // Navigation can happen before Alpine renders the replacement panel.
      if (isCurrent() && ctx.hooksReplacement)
        ctx.$refs.hookReplacementCancel?.focus();
    });
  }
  ctx.hooksChangedPaths = Array.isArray(payload.changedPaths)
    ? payload.changedPaths.filter((path: unknown) => typeof path === "string")
    : [];
  // A disk or claim-release failure can follow successful file writes, so users need current rows beside the error.
  if (
    payload.code === "hook-apply-failed" ||
    payload.code === "hook-claim-release-failed"
  ) {
    await dashboardLoadHookStates(ctx, true);
  }
}

/**
 * Prepare the request for the user's Sync, toggle or reviewed replacement action.
 * Keep replacement authority absent until the user confirms the server's exact review.
 *
 * @param action - selected Hooks control and, for a toggle, the desired enabled state
 * @param review - server review accepted by the user; absent means differing local files must be preserved
 *
 * @returns route and request fields; an empty body means sync using existing hook choices
 */
function dashboardPrepareHookActionRequest(
  action: HookUserAction,
  review?: HookReplacementReview,
): { endpoint: string; body: Record<string, unknown> } {
  // Sync reconciles the whole Hooks page; a toggle names the row whose desired state changes.
  const endpoint =
    action.kind === "sync"
      ? "/api/hooks"
      : `/api/hooks/${encodeURIComponent(action.hookId)}/toggle`;
  const body = {
    // A global sync preserves configured choices; only a row toggle supplies a new choice.
    ...(action.kind === "toggle" ? { enabled: action.enabled } : {}),
    // Each checkbox approves only its displayed decision; the identity binds both to this exact project and action.
    ...(review
      ? {
          ...(review.hasAcceptedReplacement ? { replace: true } : {}),
          ...(review.hasAcceptedPolicyChange
            ? { acceptPolicyChange: true }
            : {}),
          confirmationIdentity: review.confirmationIdentity,
        }
      : {}),
  };
  return { endpoint, body };
}

/** Name the action that just succeeded so the toast matches the control the user selected. */
function dashboardHookActionSuccessMessage(action: HookUserAction): string {
  // A row toggle confirms its new state; global sync confirms the bundled files were reconciled.
  return action.kind === "sync"
    ? "Official hook files synced"
    : `${action.hookName}: ${action.enabled ? "on" : "off"} saved`;
}

/**
 * Submit Sync, a toggle or an exact replacement retry and display its verified result.
 *
 * One coordinator binds every response branch to the same visit and save lock because users can navigate while a request is pending.
 * Error recovery: reports connection failures with a refresh instruction; partial writes reload rows while retaining recovery details.
 *
 * @param ctx - live Hooks state; one action owns the shared busy flag until its matching response finishes
 * @param action - explicit user action; sync preserves configured choices and toggle names its desired state
 *
 * @param review - matching server review; absent means no permission to discard differing local bytes
 * @returns nothing; a refusal stays visible and partial writes trigger a read of current rows
 * @throws never; a failed or incomplete hook change is shown in the Hooks banner
 */
async function dashboardRunHookAction(
  ctx: DashboardAppContext,
  action: HookUserAction,
  review?: HookReplacementReview,
): Promise<void> {
  // A loading screen or pending review cannot accept overlapping writes to shared hook files.
  if (
    ctx.hookSavingId ||
    ctx.hooksLoading ||
    ctx.upgradeReview ||
    (ctx.hooksReplacement && !review)
  )
    return;
  const projectPath = ctx.projectPath;
  const visitGeneration = ctx.hooksVisitGeneration;
  const requestGeneration = ++ctx.hooksActionGeneration;
  ctx.hooksLoadGeneration = Number(ctx.hooksLoadGeneration) + 1;
  ctx.hookSavingId = action.kind === "sync" ? "sync" : action.hookId;
  ctx.hooksReplacement = null;
  dashboardClearHookFeedback(ctx);
  /** Only this action in this visit may show a result or release the shared busy flag. */
  const isCurrent = (): boolean =>
    dashboardHookVisitIsCurrent(ctx, projectPath, visitGeneration) &&
    ctx.hooksActionGeneration === requestGeneration;
  const { endpoint, body } = dashboardPrepareHookActionRequest(action, review);
  try {
    const response = await dashboardFetch(
      `${endpoint}?path=${encodeURIComponent(projectPath)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    const payload = readRecord(await response.json(), "Hook action response");
    // A user can leave Hooks and return while the original Sync request is in flight; that stale response then changes nothing.
    if (!isCurrent()) return;
    const error = readErrorMessage(payload);
    // Refusal details describe the available recovery; no failed request earns a success toast.
    if (!response.ok || error) {
      await dashboardShowHookActionFailure(
        ctx,
        payload,
        {
          projectPath,
          visitGeneration,
          requestGeneration,
          action,
        },
        isCurrent,
      );
      return;
    }
    // Success is meaningful only with the full refreshed row set, including hooks sharing repaired files.
    if (!Array.isArray(payload.hooks))
      throw new Error(
        "Hook change returned no current hook state. Refresh to inspect the project.",
      );
    ctx.hooksState = payload.hooks as HookState[];
    ctx.showToast(dashboardHookActionSuccessMessage(action));
  } catch (error) {
    // A lost connection after clicking Sync cannot prove whether the server finished; keep an explicit refresh instruction.
    if (!isCurrent()) return;
    ctx.hooksError = `${dashboardHookRequestFailureMessage(error)} Refresh hook state before retrying.`;
  } finally {
    // A late response from an earlier action cannot unlock controls for a newer action.
    if (isCurrent()) ctx.hookSavingId = null;
  }
}

/**
 * Confirm removal of protection, then route one toggle through the shared hook operation.
 *
 * @param ctx - live Hooks state; a pending save or replacement review blocks another action
 * @param hook - selected hook row; non-togglable hooks expose no writable control
 *
 * @param shouldEnable - desired state; false may require the guardrail-removal dialog
 * @returns nothing; cancellation sends no request and keeps the row unchanged
 */
async function dashboardToggleHookState(
  ctx: DashboardAppContext,
  hook: HookState,
  shouldEnable: boolean,
): Promise<void> {
  // Shared files make simultaneous row changes unsafe to present as independent saves.
  if (
    !hook.togglable ||
    ctx.hookSavingId ||
    ctx.hooksLoading ||
    ctx.hooksReplacement
  )
    return;
  // Cancelling the disable warning leaves the user's protection in place.
  if (!dashboardConfirmHookToggle(hook, shouldEnable)) return;
  await dashboardRunHookAction(ctx, {
    kind: "toggle",
    hookId: hook.id,
    hookName: hook.name,
    enabled: shouldEnable,
  });
}

/**
 * Load agent choices and plan state, and expose project browsing actions to the dashboard.
 * Requests recover through configured runner defaults or panel errors so failed discovery does not prevent navigation.
 *
 * @param supportedAgents - declared runner metadata; installed-agent detection reads the merged app's live list instead
 * @returns agent-detection, project-browser and plan loader methods merged into the Alpine app
 * @throws never; its loadTasks and setActiveTaskPlan methods show request errors in the plan panel
 */
function dashboardAgentPlanHookLoadersFragment(
  supportedAgents: SupportedAgent[],
): DashboardAppFragment {
  return {
    /**
     * Refresh installed-agent detection for launcher defaults.
     * Use when the dashboard opens so runner selectors only prefer agents available on this machine.
     *
     * @returns whether detection succeeded; `false` means the UI keeps fallback runner state
     */
    async fetchInstalledAgents(): Promise<boolean> {
      try {
        const res = await dashboardFetch("/api/agents/installed");
        // A failed endpoint leaves the dashboard on its current runner defaults.
        if (!res.ok) return false;
        const payload = readRecord(
          await res.json(),
          "Agent detection response",
        );
        // An absent agent list gives the launcher no discovered rows; invalid individual records are omitted.
        const agents: AgentInfo[] = Array.isArray(payload.agents)
          ? payload.agents
              .map((agent: unknown) => readAgentInfo(agent))
              .filter((agent): agent is AgentInfo => agent !== null)
          : [];
        // Empty supported-agent state means the server response becomes the initial launcher list.
        if (this.supportedAgents.length === 0) this.supportedAgents = agents;
        this.allAgents = agents;
        this.installedAgents = agents.filter((agent) => agent.installed);
        this.agentsLoaded = true;
        // If the active runner is not installed, switch to the first installed choice the user can launch.
        if (
          this.installedAgents.length > 0 &&
          !this.installedAgents.find(
            (agent: AgentInfo) => agent.id === this.activeRunner,
          )
        ) {
          const [firstInstalled] = this.installedAgents;
          // Use the first available installed row as the launcher default when the previous runner is not installed.
          if (firstInstalled) this.activeRunner = firstInstalled.id;
        }
        return true;
      } catch {
        // A server connection failure or malformed agent JSON leaves configured runners available and reports unsuccessful discovery to the caller.
        return false;
      }
    },

    /**
     * Open the project browser at the current workspace path.
     * Use when the user wants to pick a project folder from the dashboard.
     *
     * @returns nothing; browser state updates through the shared helper
     */
    async openBrowser() {
      await dashboardOpenBrowser(this);
    },

    /**
     * Load child directories for a browser path.
     * Use when the user drills into a folder in the project picker.
     *
     * @param path - folder path forwarded to the browse endpoint; the server decides whether an empty path is valid
     * @returns nothing; errors are shown by the browser helper
     */
    async browseTo(path: string) {
      await dashboardBrowseTo(this, path);
    },

    /**
     * Set a browsed directory as the active project.
     * Use when the user chooses a folder from the project browser.
     *
     * @param dir - decoded browser row; project rows select a workspace, while other directories continue browsing
     * @returns nothing; project selection updates through the shared helper
     */
    selectDir(dir: BrowseDir) {
      dashboardSelectDir(this, dir);
    },

    /**
     * Load plan state for the selected project.
     * Use when the Task Plan panel opens or the user switches plans.
     *
     * @param planName - optional plan to load; absent means use the currently selected plan
     * @returns nothing; endpoint errors recover into the plan banner and stale responses are ignored
     * @throws never; a failed request is shown in the plan panel
     */
    async loadTasks(planName?: string) {
      this.tasksLoading = true;
      this.tasksError = "";
      const requestProjectPath = this.projectPath;
      // Without an explicit choice, reopening Plans keeps the selected plan name for this request.
      const requestedPlan = planName ?? this.selectedTaskPlan;
      // A missing or empty plan name leaves the server to choose the plan returned for this project.
      const planParam = requestedPlan
        ? `&plan=${encodeURIComponent(requestedPlan)}`
        : "";
      try {
        const res = await dashboardFetch(
          `/api/plans?path=${encodeURIComponent(requestProjectPath)}${planParam}`,
        );
        const payload = readRecord(await res.json(), "Tasks response");
        const error = readErrorMessage(payload);
        // Endpoint errors should show in the plan panel rather than replacing task state silently.
        if (error) throw new Error(error);
        // The user switched projects before tasks returned, so leave the new project alone.
        if (this.projectPath !== requestProjectPath) return;
        const state = readTaskState(payload);
        this.tasksState = state;
        this.selectedTaskPlan = state.selectedPlan;
      } catch (err) {
        // A rejected plan request, lost server connection, or malformed state clears this project's plan result and shows its error.
        // Late errors for another project should not overwrite the current plan panel.
        if (this.projectPath !== requestProjectPath) return;
        this.tasksState = null;
        this.tasksError = err instanceof Error ? err.message : String(err);
      } finally {
        // Only the matching request may clear the plan-panel loading spinner.
        if (this.projectPath === requestProjectPath) this.tasksLoading = false;
      }
    },

    /**
     * Select a task plan and reload its milestones.
     * Use when the user chooses a different plan from the plan picker.
     *
     * @param planName - selected plan directory; an empty name omits the plan query so the server chooses the returned plan
     * @returns nothing; loading runs asynchronously
     */
    selectTaskPlan(planName: string) {
      this.selectedTaskPlan = planName;
      void this.loadTasks(planName);
    },

    /**
     * Persist the active task plan for the selected project.
     * Use when the user pins a plan as the dashboard's current task context.
     *
     * @param planName - plan to activate; empty means no save is attempted
     * @returns nothing; endpoint errors recover into the plan banner and leave the prior selection intact
     * @throws never; a failed save is shown in the plan panel and a toast
     */
    async setActiveTaskPlan(planName: string) {
      // Empty names or an active save should not start another plan activation.
      if (!planName || this.tasksActivePlanSaving) return;
      this.tasksActivePlanSaving = planName;
      this.tasksError = "";
      const requestProjectPath = this.projectPath;
      try {
        const res = await dashboardFetch(
          `/api/plans?path=${encodeURIComponent(requestProjectPath)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ plan: planName }),
          },
        );
        const payload = readRecord(await res.json(), "Tasks response");
        const error = readErrorMessage(payload);
        // Save failures are shown in the plan panel and toast.
        if (error) throw new Error(error);
        // The user switched projects before the save returned, so do not overwrite the new panel.
        if (this.projectPath !== requestProjectPath) return;
        const state = readTaskState(payload);
        this.tasksState = state;
        this.selectedTaskPlan = state.selectedPlan;
        this.showToast(`Active plan set to ${planName}`);
      } catch (err) {
        // A refused activation or failed request keeps the prior plan result and reports the save error for the current project.
        // Late errors for another project should not interrupt the current plan panel.
        if (this.projectPath !== requestProjectPath) return;
        this.tasksError = err instanceof Error ? err.message : String(err);
        this.showToast(this.tasksError || "Active plan update failed", true);
      } finally {
        // Clear the saving state only for the matching project and plan button.
        if (
          this.projectPath === requestProjectPath &&
          this.tasksActivePlanSaving === planName
        ) {
          this.tasksActivePlanSaving = null;
        }
      }
    },
  };
}

/**
 * Format milestone progress for Plans and load the hook state used by the Hooks view.
 * Formatting uses existing rows; the hook loader reports failed requests through the Hooks banner.
 *
 * @returns dashboard fragment merged into the app alongside the plan loaders
 */
function dashboardTaskDisplayFragment(): DashboardAppFragment {
  return {
    /**
     * Format completed and total task counts for one milestone row.
     * Use in the task-plan table so users can scan progress at a glance.
     *
     * @param milestone - milestone summary; zero totals show `0/0` for an empty plan section
     * @returns compact completed/total label for the row
     */
    taskProgressLabel(milestone: TaskMilestoneSummary): string {
      return `${milestone.completedTasks}/${milestone.totalTasks}`;
    },

    /**
     * Convert milestone checkbox progress to a progress-bar percentage.
     * Use in the task-plan table beside the completed/total label.
     *
     * @param milestone - milestone summary; zero total tasks means the bar stays empty
     * @returns integer progress percent; zero means no visible task progress
     */
    taskProgressPct(milestone: TaskMilestoneSummary): number {
      // Empty milestones keep the progress bar at zero instead of dividing by zero.
      if (milestone.totalTasks <= 0) return 0;
      return Math.round(
        (milestone.completedTasks / milestone.totalTasks) * 100,
      );
    },

    /**
     * Format a milestone modified timestamp for the plan table.
     * Use so users can tell whether task files changed recently.
     *
     * @param isoTimestamp - timestamp string; empty or invalid values display as unknown
     * @returns localized timestamp label, or `unknown` when the date cannot be trusted
     */
    taskModifiedLabel(isoTimestamp: string): string {
      // Empty timestamps mean the plan reader could not prove when the file changed.
      if (!isoTimestamp) return "unknown";
      const date = new Date(isoTimestamp);
      // Invalid timestamps are hidden behind a neutral label instead of showing `Invalid Date`.
      if (Number.isNaN(date.getTime())) return "unknown";
      return date.toLocaleString();
    },

    /**
     * Load hook state for the selected project.
     * Use when the Hooks panel opens or the project changes.
     *
     * @returns nothing; endpoint errors recover into the Hooks banner and stale responses are ignored
     */
    async loadHooks() {
      // Refresh cannot dismiss a replacement review or race a hook write.
      if (this.hookSavingId || this.hooksReplacement) return;
      await dashboardLoadHookStates(this);
    },
  };
}

/**
 * Show the current visit's upgrade preview, completed changes or server refusal.
 *
 * @throws when a successful response lacks the result or review for this project, so the caller requests a fresh review
 */
function dashboardShowUpgradeResponse(
  ctx: DashboardAppContext,
  response: Response,
  payload: JsonRecord,
  apply: boolean,
): void {
  const error = readErrorMessage(payload);
  if (!response.ok || error) {
    ctx.hooksError = error || "Review the upgrade again before retrying.";
    return;
  }
  if (!apply) {
    if (
      payload.projectPath !== ctx.projectPath ||
      !Array.isArray(payload.changes)
    )
      throw new Error("Unexpected upgrade project");
    ctx.upgradeReview = payload;
    return;
  }
  if (!Array.isArray(payload.hooks) || typeof payload.message !== "string")
    throw new Error("Missing upgrade result");
  ctx.hooksState = payload.hooks;
  ctx.upgradeResult = [
    payload.message,
    ...(Array.isArray(payload.retained) ? payload.retained : []),
  ].join("\n");
}

/**
 * Connect the Hooks page and setup prompts to the selected project.
 * The project upgrade and standalone hook actions share a busy flag so only one request can change the installation at a time.
 *
 * @param supportedAgents - declared runner metadata; row helpers read the live supported-agent list on the merged app
 * @returns actions for project upgrades, hook reviews and setup, plus the helpers that render hook coverage
 * @throws never during construction. The returned actions handle request failures when the user invokes them.
 */
function dashboardHookSetupActionsFragment(
  supportedAgents: SupportedAgent[],
): DashboardAppFragment {
  return {
    /**
     * Request a preview or apply the review currently shown for this project.
     *
     * @param apply - true when the user clicks Apply, false to fetch a new review
     * @throws never for request failures. The Hooks page shows the error and requires a fresh review.
     */
    async projectUpgrade(apply = false): Promise<void> {
      if (this.hookSavingId || this.hooksLoading || this.hooksReplacement)
        return;
      const project = this.projectPath;
      const visit = this.hooksVisitGeneration;
      const review = this.upgradeReview;
      if (
        apply &&
        (!review?.reviewId ||
          review.projectPath !== project ||
          review.verdict !== "approval-needed")
      )
        return;
      this.hookSavingId = "upgrade";
      dashboardClearHookFeedback(this);
      // Discard the displayed review before sending the request so a failed submission cannot reuse it.
      this.upgradeReview = null;
      try {
        const response = await dashboardFetch(
          "/api/upgrade?path=" + encodeURIComponent(project),
          apply
            ? {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ reviewId: review.reviewId }),
              }
            : { method: "GET" },
        );
        const payload = readRecord(await response.json(), "Project upgrade");
        if (!dashboardHookVisitIsCurrent(this, project, visit)) return;
        dashboardShowUpgradeResponse(this, response, payload, apply);
      } catch {
        // A dropped connection can hide a successful write. Ask for a fresh review only if the same project visit is still open.
        if (dashboardHookVisitIsCurrent(this, project, visit))
          this.hooksError =
            "Could not confirm the upgrade result. Refresh and review the project again.";
      } finally {
        if (dashboardHookVisitIsCurrent(this, project, visit)) {
          this.hookSavingId = null;
          // An earlier agent may already have upgraded. Keep the error visible and block further actions while the rows reload.
          if (apply && this.hooksError)
            await dashboardLoadHookStates(this, true);
        }
      }
    },

    /** Sync bundled official files while keeping the project's configured enabled choices. */
    async syncOfficialHooks(): Promise<void> {
      await dashboardRunHookAction(this, { kind: "sync" });
    },

    /** Cancel a replacement review without submitting another request or altering project files. */
    cancelHookReplacement(): void {
      // An already-submitted replacement must finish before its controls become available again.
      if (this.hookSavingId) return;
      this.hooksReplacement = null;
    },

    /** Submit the accepted file, registration and policy choices only while this review still belongs to the current visit. */
    async confirmHookReplacement(): Promise<void> {
      const review = this.hooksReplacement as HookReplacementReview | null;
      // Closing the review or switching away removes its authority, even after returning to the same project.
      if (
        !review ||
        !dashboardHookVisitIsCurrent(
          this,
          review.projectPath,
          review.visitGeneration,
        ) ||
        review.requestGeneration !== this.hooksActionGeneration
      )
        return;
      // Switching registrations and overwriting files share a checkbox. Policy changes require separate consent.
      if (
        (review.policyReview && !review.hasAcceptedPolicyChange) ||
        ((review.conflicts.length > 0 ||
          review.retainedRuntimePaths.length > 0) &&
          !review.hasAcceptedReplacement)
      )
        return;
      await dashboardRunHookAction(this, review.action, review);
    },

    /**
     * Group clock reminders under Workflow and Gruff under Quality.
     * Safety includes the Git and GitHub guard.
     *
     * @param hook - hook row to classify; unknown ids fall back to the safety section
     * @returns hook section used for grouping and counts
     */
    hookSectionFor(hook: HookState): HookSection {
      if (hook.id === "milestone-timing") return "workflow";
      if (hook.id === "gruff-code-quality") return "quality";
      return "safety";
    },

    /**
     * Choose the visual tone for a hook section.
     * Use to color hook cards by the kind of user risk they represent.
     *
     * @param hook - hook row to style; unknown sections fall back to the strongest safety tone
     * @returns hook tone class name used by the dashboard
     */
    hookTone(hook: HookState): HookTone {
      const section = this.hookSectionFor(hook);
      // Workflow hooks are informational process aids.
      if (section === "workflow") return "workflow";
      // Quality hooks produce review feedback, so they use a neutral tone.
      if (section === "quality") return "neutral";
      return "danger";
    },

    /**
     * Limit the Drift filter and Re-sync action to agents shown on the project's hook card.
     *
     * @param hook - hook row with the project's agent IDs and their registration state
     * @returns false when the project has no agents or none reports drift
     */
    hookHasDrift(hook: HookState): boolean {
      return hook.projectAgentIds.some((id) => Boolean(hook.agents[id]?.drift));
    },
  };
}

/** Project agents with the same status share a line on the hook card. */
interface HookCoverageGroup {
  label: string;
  severity: HookEffectiveSeverity;
  agents: string[];
}

/** A stale command is still present and Sync may replace local edits. */
function hasHookCommandMismatch(state: HookAgentState): boolean {
  return (
    state.effectiveState.status === "not-registered" &&
    state.registrationIssue === "command-or-response-mismatch"
  );
}

/**
 * Choose the status shown beside each project agent on the hook card.
 * A configured agent can still have delivery evidence from an earlier build. The details show that history separately.
 */
function dashboardHookCoverage(
  hook: HookState,
  state: HookAgentState | undefined,
): Pick<HookCoverageGroup, "label" | "severity"> {
  if (!state) return { label: "Refresh to check status", severity: "warning" };
  if (state.drift === "desired-off-actual-on") {
    return { label: "Still registered", severity: "warning" };
  }
  const { status, severity } = state.effectiveState;
  // Report a known delivery failure even when the registry also excludes that agent.
  const alerts: Partial<Record<HookEffectiveStatus, string>> = {
    "result-undelivered": "Feedback unavailable",
    "runtime-untrusted": "Inspect untrusted files",
    "provider-capture-untrusted": "Untrusted provider capture",
    "not-observed": "Verification needed",
    "scenario-unverified": "Verification needed",
  };
  const alert = alerts[status];
  if (alert) return { label: alert, severity };
  if (
    !state.supported ||
    status === "provider-live-unsupported" ||
    status === "provider-documented-unsupported"
  ) {
    return { label: "Unsupported", severity: "neutral" };
  }
  if (!hook.enabled) return { label: "Available", severity: "neutral" };
  if (hasHookCommandMismatch(state))
    return { label: "Registered command differs", severity };
  if (status === "not-registered") {
    return {
      label: state.repairCommand ? "Not registered" : state.repairSummary,
      severity,
    };
  }
  if (status === "installation-stale") {
    return {
      label: state.repairCommand
        ? "Sync required"
        : "Review files before syncing",
      severity,
    };
  }
  return { label: "Configured", severity: "neutral" };
}

/** Group agents that share a local state, keeping detailed delivery evidence in the disclosure. */
function dashboardHookSummaryFragment(): DashboardAppFragment {
  return {
    /** Group by the label on the card so a shared problem is shown once. */
    hookCoverage(hook: HookState): HookCoverageGroup[] {
      const groups = new Map<string, HookCoverageGroup>();
      for (const id of hook.projectAgentIds) {
        const coverage = dashboardHookCoverage(hook, hook.agents[id]);
        const group = groups.get(coverage.label) ?? { ...coverage, agents: [] };
        group.agents.push(this.agentName(id));
        groups.set(coverage.label, group);
      }
      return [...groups.values()];
    },

    /** Show project setup and local repairs without turning past releases into user tasks. */
    hookDiagnostics(hook: HookState) {
      return hook.projectAgentIds.map((id) => {
        const state = hook.agents[id];
        const coverage = dashboardHookCoverage(hook, state);
        const row = { id, ...coverage, command: null, detail: "" };
        if (!state)
          return { ...row, detail: "Refresh hook state for this project." };
        if (!state.supported) return { ...row, detail: state.reason };
        if (
          id === "antigravity" &&
          hook.enabled &&
          coverage.label === "Configured"
        ) {
          if (hook.id === "gruff-code-quality")
            return {
              ...row,
              detail:
                "Gruff checks edited files before the next model call in this conversation.",
            };
          if (hook.id === "post-turn-safety")
            return {
              ...row,
              detail:
                "Antigravity can resume once to address findings. It scans again before stopping.",
            };
        }
        if (state.drift === "desired-off-actual-on") {
          return { ...row, detail: "Re-sync to apply the disabled setting." };
        }
        if (coverage.severity === "neutral") return row;
        return {
          ...row,
          detail: [
            state.reason,
            hasHookCommandMismatch(state) && state.repairCommand
              ? "Review local edits before running Sync to replace the managed command."
              : state.repairSummary,
          ]
            .filter((text) => text && text !== row.label)
            .join(" "),
          command: state.repairCommand,
        };
      });
    },

    /** Preserve registry labels and delivery history for maintainers checking a release. */
    hookDeliveryEvidence(hook: HookState) {
      if (!hook.enabled) return [];
      return hook.projectAgentIds.flatMap((id) => {
        const state = hook.agents[id];
        if (!state) return [];
        const { status, severity } = state.effectiveState;
        return [
          {
            id,
            label: hasHookCommandMismatch(state)
              ? "Registered command differs"
              : state.effectiveStateLabel || status,
            severity,
            detail: state.supported ? state.repairSummary : state.reason,
          },
        ];
      });
    },
  };
}

/**
 * Build the Hooks view's filtering, grouping, and per-row actions.
 *
 * A user reaches these by clicking a filter chip, expanding a section, or toggling or resyncing one hook.
 *
 * @returns dashboard fragment merged into the app alongside the hook summaries
 */
function dashboardHookFilterActionsFragment(): DashboardAppFragment {
  return {
    /**
     * Apply the selected filter before searching the hook list.
     * Needs attention uses the warning and danger statuses on the card. Drift checks registration differences.
     *
     * @param hook - hook row with the user's enabled choice and per-agent status
     *
     * @param filter - selected filter chip; unknown values show the hook
     * @returns whether the hook should stay visible for that filter
     */
    hookMatchesFilter(hook: HookState, filter: HookFilter): boolean {
      // Enabled filter shows only hooks the user wants active.
      if (filter === "enabled") return hook.enabled;
      // Disabled filter shows hooks the user has turned off.
      if (filter === "disabled") return !hook.enabled;
      if (filter === "attention") {
        return this.hookCoverage(hook).some(
          (group: HookCoverageGroup) =>
            group.severity === "warning" || group.severity === "danger",
        );
      }
      // Drift filter shows hooks whose installed state needs repair.
      if (filter === "drift") return this.hookHasDrift(hook);
      return true;
    },

    /**
     * Count hooks that would appear under one filter chip.
     * Use for filter badges in the Hooks view.
     *
     * @param filter - hook filter to count; unknown values count all hooks
     * @returns matching hook count; zero means that filter has no rows
     */
    hookFilterCount(filter: HookFilter): number {
      return this.hooksState.filter((hook: HookState) =>
        this.hookMatchesFilter(hook, filter),
      ).length;
    },

    /**
     * Return hooks matching the selected filter and search query.
     * Use to drive the visible Hooks table rows.
     *
     * @returns filtered hook rows; empty array means the table shows its no-results state
     */
    filteredHooks(): HookState[] {
      const query = this.hooksSearch.trim().toLowerCase();
      return this.hooksState.filter((hook: HookState) => {
        // Filter-chip mismatches are hidden before search text is applied.
        if (!this.hookMatchesFilter(hook, this.hooksFilter)) return false;
        // Empty search text means every hook matching the chip remains visible.
        if (!query) return true;
        return [hook.name, hook.id, hook.description].some((value: string) =>
          value.toLowerCase().includes(query),
        );
      });
    },

    /**
     * Return filtered hooks that belong to one dashboard section.
     * Use to render sectioned hook groups after filtering and search.
     *
     * @param section - typed section selected by the Hooks view; sections without matching hooks render no rows
     * @returns visible hooks for that section
     */
    hooksForSection(section: HookSection): HookState[] {
      return this.filteredHooks().filter(
        (hook: HookState) => this.hookSectionFor(hook) === section,
      );
    },

    /**
     * Count filtered hooks in one dashboard section.
     * Use for section headers in the Hooks view.
     *
     * @param section - typed section whose visible rows supply the count; an empty section returns zero
     * @returns visible hook count for that section
     */
    hookSectionCount(section: HookSection): number {
      return this.hooksForSection(section).length;
    },

    /**
     * Persist one hook toggle from the Hooks table.
     * Use when the user flips a guardrail switch.
     *
     * @param hook - hook row being toggled; non-togglable hooks are ignored by the shared helper
     *
     * @param shouldEnable - desired enabled state; `false` may prompt for confirmation
     * @returns nothing; failures remain visible in the Hooks panel
     */
    async toggleHook(hook: HookState, shouldEnable: boolean) {
      await dashboardToggleHookState(this, hook, shouldEnable);
    },

    /**
     * Reapply a hook's desired state to repair installed drift.
     * Use when the user clicks resync on a drifted hook row.
     *
     * @param hook - drifted hook row; empty agent state still resyncs desired state through the server
     * @returns nothing; the shared toggle path updates rows and errors
     */
    async resyncHook(hook: HookState) {
      await this.toggleHook(hook, hook.enabled);
    },

    /**
     * Detect the selected project's stack.
     * Use so setup prompts can include project-specific toolchain context.
     *
     * @returns nothing; detection state updates through the shared helper
     */
    async detectStack() {
      await dashboardDetectStack(this);
    },

    /**
     * Generate setup output for the active setup-view agent.
     * Use when the user asks the dashboard to prepare agent setup instructions.
     *
     * @param shouldForce - when true, regenerate even if cached setup output exists
     * @returns nothing; setup prompt state updates through the shared helper
     */
    async generateSetupPrompt(shouldForce = false) {
      await dashboardGenerateSetupPrompt(this, { force: shouldForce });
    },

    /**
     * Generate setup output for a specific target agent.
     * Use when an agent card asks for setup instructions for that runner.
     *
     * @param targetAgent - supported runner selected for setup; its ID selects the generated prompt and cache entry
     *
     * @param shouldForce - when true, regenerate even if cached setup output exists
     * @returns setup-generation result from the shared helper
     */
    async generateSetupPromptForAgent(
      targetAgent: RunnerId,
      shouldForce = false,
    ) {
      return dashboardGenerateSetupPromptForAgent(this, targetAgent, {
        force: shouldForce,
      });
    },
  };
}
