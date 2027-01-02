/** Reports are fetched per visit. Editable prompts belong to a single project and never enter a request. */

const instructionDiscovery = {
  any: "Check scoped rules, imports and overrides for a real project path.",
  claude:
    "For a real path, trace CLAUDE.md imports, nested instructions and matching .claude/rules/ files.",
  codex:
    "For a real path, trace AGENTS.md and AGENTS.override.md from the root to the target directory.",
};

/** Only the discovery step varies by recipient. Never interpolate project or report data. */
function instructionPrompt(recipient: InstructionRecipient) {
  return `Review AGENTS.md and CLAUDE.md without editing files. If only one exists, review it on its own.

Follow .goat-flow/skill-docs/playbooks/agent-instruction-files.md if available.

1. Identify the rules
${instructionDiscovery[recipient]} Preserve intentional differences between agents.

2. Check the evidence
Verify commands against scripts and CI. Resolve links and check approval boundaries. Mark unsupported claims as unverified.

3. Walk through three tasks
For a question, an allowed edit and a restricted change, describe each agent’s first action, stop point and required proof. Use real paths. Keep the tasks hypothetical.

4. Report findings
Put permission conflicts first, then stale rules and optional cleanup. Give the file, exact phrase, evidence, impact, proposed wording and verification steps. Flag decisions that need my approval.`;
}

/** Give each recipient an independent starting prompt so switching preserves local edits. */
function instructionDrafts() {
  return {
    any: instructionPrompt("any"),
    claude: instructionPrompt("claude"),
    codex: instructionPrompt("codex"),
  };
}

/** Keep report loading and prompt editing together so both follow project and view changes. */
function dashboardInstructionEvaluatorFragment(): DashboardAppFragment {
  return {
    instructionReport: null as InstructionReport | null,
    instructionStatus: "idle",
    instructionVisit: 0,
    instructionMenuOpen: false,

    /**
     * Clear the previous report on every visit, even when returning to the same project.
     * @throws A failed HTTP response raises a local error. This method catches it and marks only the current visit as failed.
     */
    async visitInstructions(projectChanged: boolean) {
      const visit = ++this.instructionVisit;
      this.instructionReport = null;
      this.instructionStatus = "idle";
      this.instructionMenuOpen = false;
      this.leaveInstructionDraft(projectChanged);
      const root: string = this.projectPath;
      if (this.activeView !== "instruction-evaluator" || !root.trim()) return;
      this.instructionStatus = "loading";
      // A path comparison alone cannot distinguish the first A from a later A after visiting B.
      const current = () =>
        this.instructionVisit === visit &&
        this.projectPath === root &&
        this.activeView === "instruction-evaluator";
      try {
        const response = await dashboardFetch(
          `/api/instruction-evaluator?path=${encodeURIComponent(root)}`,
        );
        if (!response.ok) throw new Error("Report unavailable");
        const report = readInstructionReport(await response.json());
        if (!current()) return;
        this.instructionReport = report;
        this.instructionStatus = "ready";
      } catch {
        // Keep the local prompt usable when the server cannot deliver this visit's report.
        if (current()) this.instructionStatus = "failed";
      }
    },

    instructionCopyId: 0,
    instructionCopyStatus: "",
    /** Invalidate pending copies when leaving the editor. Only a project change discards drafts. */
    leaveInstructionDraft(projectChanged: boolean) {
      this.instructionCopyId++;
      this.instructionCopyStatus = "";
      this.instructionEditing = false;
      if (projectChanged) {
        this.instructionDrafts = instructionDrafts();
        this.instructionRecipient = "any";
      }
    },

    instructionRecipient: "any",
    instructionDrafts: instructionDrafts(),
    get instructionText(): string {
      return this.instructionDrafts[this.instructionRecipient];
    },
    /** Close the editor before showing the selected recipient's saved text. */
    selectInstructionRecipient(recipient: InstructionRecipient) {
      this.leaveInstructionDraft(false);
      this.instructionRecipient = recipient;
    },

    instructionEditing: false,
    get instructionWords(): number {
      return (this.instructionText as string).match(/\S+/g)?.length ?? 0;
    },
    get instructionEdited(): boolean {
      return (
        this.instructionText !== instructionPrompt(this.instructionRecipient)
      );
    },
    get instructionSegments() {
      // Render emphasis as text nodes. Joining every segment preserves whitespace and literal markup.
      return (this.instructionText as string)
        .split(/(^\d+\. [^\n]+|AGENTS\.md|CLAUDE\.md)/gm)
        .map((text, i) => ({ text, emphasis: i % 2 === 1 }));
    },
    /** Clear copy feedback because it describes the previous text. */
    editInstructionText(text: string) {
      this.instructionCopyId++;
      this.instructionCopyStatus = "";
      this.instructionDrafts[this.instructionRecipient] = text;
    },
    /** Wait for the editor to become visible before focusing it. */
    toggleInstructionEditor() {
      this.instructionEditing = !this.instructionEditing;
      if (this.instructionEditing)
        this.$nextTick(() => this.$refs.instructionEditor.focus());
    },
    /** Ask before replacing the current recipient's draft with its original prompt. */
    resetInstructionPrompt() {
      if (
        window.confirm(
          "Reset this prompt? Your edits for this recipient will be lost.",
        )
      ) {
        this.editInstructionText(instructionPrompt(this.instructionRecipient));
      }
    },

    /** Tie clipboard feedback to the visit, recipient and exact draft that initiated it. */
    async copyInstructionPrompt() {
      const text: string = this.instructionText;
      if (!text.trim()) return;
      const request = ++this.instructionCopyId;
      const project = this.projectPath;
      /** Ignore late clipboard results and timers after a change of view, project, recipient or text. */
      const current = () =>
        this.activeView === "instruction-evaluator" &&
        this.projectPath === project &&
        request === this.instructionCopyId;
      this.instructionCopyStatus = "";
      let copied = false;
      try {
        copied = await this.copyTextToClipboard(text);
      } catch {
        // The shared textarea fallback can throw when the browser denies clipboard access.
      }
      if (!current()) return;
      if (copied) {
        this.instructionCopyStatus = "Copied";
        setTimeout(() => {
          if (current()) this.instructionCopyStatus = "";
        }, 2000);
        return;
      }
      this.instructionEditing = true;
      this.instructionCopyStatus = "Select Copy in your browser.";
      this.$nextTick(() => {
        if (!current()) return;
        this.$refs.instructionEditor.focus();
        this.$refs.instructionEditor.select();
      });
    },
  };
}
