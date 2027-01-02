/**
 * Type declarations for the GOAT Flow dashboard (browser environment).
 * These types are shared across all dashboard script files.
 * Use them when API payloads add fields that browser helpers must preserve for users.
 */

/** Dashboard-local runner union. Keep this aligned with `AgentId` in `src/cli/types.ts`.
 *  Do not import CLI types here; the dashboard ambient build must stay browser-only. */
type RunnerId = "claude" | "codex" | "antigravity" | "copilot";
type PromptInvocationStyle = "slash" | "dollar";
type SkillSource = "installed" | "agent-mirror" | "github-mirror";
type SessionStatus = "starting" | "active" | "terminated";

// ---------------------------------------------------------------------------
// Dashboard API response types
// ---------------------------------------------------------------------------

/** Supported agent metadata injected into the dashboard shell. */
interface SupportedAgent {
  id: RunnerId;
  name: string;
  terminalBinary: string;
  setupSurfaces: string[];
  promptInvocationStyle: PromptInvocationStyle;
  skillSource: SkillSource;
  supportsPostTurnHook: boolean;
}

/** Agent detection info from `/api/agents/installed`. */
interface AgentInfo extends SupportedAgent {
  installed: boolean;
  version: string | null;
}

/** Browser directory entry from `/api/browse`. */
interface BrowseDir {
  name: string;
  path: string;
  isProject: boolean;
}

/** Project entry shown in the dashboard Projects view. */
type ProjectIdentitySource = "git-remote" | "goat-marker" | "path";

/** Saved project identity plus install-state summary shown in the Projects view. */
interface ProjectEntry {
  path: string;
  paths?: string[];
  identity?: string;
  identitySource?: ProjectIdentitySource;
  remoteUrlHash?: string;
  markerId?: string;
  archivedAt?: string;
  discovered?: boolean;
  state: string;
  action: string;
  details: string;
}

/** Milestone summary from the selected project's `.goat-flow/plans/`. */
interface TaskMilestoneSummary {
  filename: string;
  path: string;
  title: string;
  status: string;
  objective: string;
  totalTasks: number;
  completedTasks: number;
  modifiedAt: string;
}

/** Top-level plan directory summary from `.goat-flow/plans/`. */
interface TaskPlanSummary extends Record<"active", boolean> {
  name: string;
  path: string;
  modifiedAt: string;
  milestoneCount: number;
}

/** Response from `/api/plans` after reading or changing active plan state. */
interface TaskState {
  planRoot: string;
  /** Deprecated compatibility alias for older `/api/tasks` callers. */
  taskRoot: string;
  exists: boolean;
  active: string | null;
  activeExists: boolean;
  selectedPlan: string | null;
  plans: TaskPlanSummary[];
  milestones: TaskMilestoneSummary[];
}

/** Quality-assessment prompt payload returned by `/api/quality`. */
interface QualityResult {
  command: "quality";
  agent: RunnerId;
  auditStatus: AuditStatus | "unavailable";
  auditCacheStatus: "hit" | "miss" | "bypass";
  auditSummary: string;
  prompt: string;
  /** Staged-draft persistence variant used when launching a Claude reporting session (ADR-044). */
  launchPrompt: string;
}

/** Descriptive statistics supplied by saved history, with legacy evidence labelled. */
interface QualityRepeatSpread {
  kind: "controlled" | "observational";
  sampleSize: number;
  setup: { median: number; min: number; max: number; range: number };
  system: { median: number; min: number; max: number; range: number };
}

/** One row in the quality-history trend table from `/api/quality/history`. */
interface QualityHistoryRow {
  repeatSpread?: QualityRepeatSpread | null;
  id: string;
  date: string;
  agent: RunnerId;
  setupTotal: number;
  systemTotal: number;
  setupDelta: number | null;
  systemDelta: number | null;
  blockerCount: number;
  majorCount: number;
  minorCount: number;
}

/** Latest quality-history summary payload from `/api/quality/history`. */
interface QualityHistoryLatest {
  id: string;
  date: string;
  time: string;
  agent: RunnerId;
  setupTotal: number;
  systemTotal: number;
  blockerCount: number;
  majorCount: number;
  minorCount: number;
}

// ---------------------------------------------------------------------------
// Terminal types
// ---------------------------------------------------------------------------

/** Server-side terminal session info, enriched by `/api/terminal/sessions`. */
type TerminalAccessMode = "workspace" | "reporting";

/** Server session contract preserved before browser-local reconnect state is merged. */
interface ServerSessionInfo {
  id: string;
  status: SessionStatus;
  createdAt: string;
  projectPath: string;
  cwd: string;
  targetPath: string;
  runner: RunnerId;
  accessMode: TerminalAccessMode;
  /** Whether retry/reconnect must restore dashboard-owned quality draft capture. */
  captureQualityDrafts: boolean;
  /** Mode-selected report owner, or null when the launch did not declare one. */
  qualityReportProjectPath: string | null;
  lastInputAt: number;
  age?: number | undefined;
  idleDuration?: number | undefined;
  projectName?: string | undefined;
}

/** Local terminal session tracked by the frontend Alpine state. */
type TerminalLoadingPhase = "connecting" | "loading" | "ready" | "error";

/** Alpine-reactive terminal session state; xterm/WebSocket handles live in TerminalRefs. */
interface LocalSession
  extends
    Record<"connected" | "ended", boolean>,
    Partial<Record<"awaitingInput", boolean>> {
  id: string;
  runner: RunnerId;
  promptLabel: string;
  projectPath: string;
  cwd: string;
  targetPath: string;
  accessMode: TerminalAccessMode;
  captureQualityDrafts: boolean;
  /** Owner retained across retries so Codex and Claude keep the same quality destination. */
  qualityReportProjectPath: string | null;
  startTime: number;
  lastInputTime: number;
  outputTail?: string;
  /** Set when a restored session had started before the user left the project, because its earlier output is gone. */
  hasStarted?: boolean;
  /** Loading overlay state: create/mount -> connecting, ws open -> loading, first output -> ready, pre-output failure -> error. */
  loadingPhase: TerminalLoadingPhase;
  loadingError?: string | undefined;
  loadingShowSlowHint?: boolean;
  loadingShowRetry?: boolean;
  age: string;
  presetId: string | null;
}

/** Non-reactive xterm/WebSocket handles kept outside Alpine's proxy state. */
interface TerminalRefs {
  ws?: WebSocket;
  xterm?: XTermInstance;
  cleanup?: () => void;
  ageInterval?: ReturnType<typeof setInterval> | undefined;
  awaitingInputTimer?: ReturnType<typeof setTimeout> | undefined;
  pasteSubmitTimer?: ReturnType<typeof setTimeout> | undefined;
  pasteSubmitQueue?:
    Array<{ data: string; shouldDelaySubmit: boolean }> | undefined;
  pasteSubmitOutputTail?: string | undefined;
  pasteSubmitAwaitingCommit?: boolean;
  pasteSubmitFallbackSubmitted?: boolean;
  launchPrompt?: string | undefined;
  retryPrompt?: string;
  retryPromptLabel?: string | null;
  retryPresetId?: string | null;
  retryCwdPath?: string | null;
  retryTargetPath?: string | null;
  retryAccessMode?: TerminalAccessMode;
  retryCaptureQualityDrafts?: boolean;
  retryQualityReportProjectPath?: string | null;
  /** True once the runner received a prompt or typing, so text that looks like a startup error is part of its work. */
  inputSent?: boolean;
  loadingSlowTimer?: ReturnType<typeof setTimeout> | undefined;
  loadingRetryTimer?: ReturnType<typeof setTimeout> | undefined;
  launchPromptFallbackTimer?: ReturnType<typeof setTimeout> | undefined;
  launchPromptQuietTimer?: ReturnType<typeof setTimeout> | undefined;
  launchPromptOutputSeen?: boolean;
}

/** Session metadata cached per project so the UI can reconnect after a switch. */
interface SavedSession {
  sessionId: string;
  startTime: number;
  prompt: string;
  agent: RunnerId;
  cwd: string;
  targetPath: string;
  accessMode: TerminalAccessMode;
  captureQualityDrafts: boolean;
  /** Owner retained while the user switches projects; null means no quality owner was declared. */
  qualityReportProjectPath: string | null;
  /** True once the runner has printed something, so the restored pane does not show it as still starting. */
  hasStarted: boolean;
}

// ---------------------------------------------------------------------------
// Preset types
// ---------------------------------------------------------------------------

/** Preset prompt configuration for the workspace launcher. */
interface Preset {
  id: string;
  name: string;
  desc: string;
  prompt: string;
  cat: string;
  route?: string | undefined;
  source?: string | undefined;
  globalSafe?: boolean | undefined;
  internalOnly?: boolean | undefined;
  qualityWorkflow?: boolean | undefined;
  requiresGh?: boolean | undefined;
  requiresPrOrIssue?: boolean | undefined;
  requiresLocalDiff?: boolean | undefined;
  requiresUiApp?: boolean | undefined;
  requiresDependencyFiles?: boolean | undefined;
  requiresGoatFlowInstall?: boolean | undefined;
  mayCheckoutBranch?: boolean | undefined;
  requiresCleanWorktree?: boolean | undefined;
  mayWriteFiles?: boolean | undefined;
  artifactRequired?: boolean | undefined;
  bestTargetSurfaces?: string[] | undefined;
  fallbackPrompt?: string | undefined;
  costTier?: "low" | "medium" | "high" | undefined;
}

/** Compact compatibility badge shown for preset prerequisites and fit. */
interface PresetBadge {
  label: string;
  title: string;
  tone: "neutral" | "good" | "warn" | "danger" | "ui";
}

/** Browser-local custom prompt persisted outside the built-in preset catalog. */
interface CustomPrompt {
  id: string;
  name: string;
  desc: string;
  prompt: string;
  route: string;
  runnerHint: RunnerId | "any";
  requiresGh: boolean;
  requiresPrOrIssue: boolean;
  requiresLocalDiff: boolean;
  requiresUiApp: boolean;
  requiresDependencyFiles: boolean;
  requiresGoatFlowInstall: boolean;
  mayCheckoutBranch: boolean;
  requiresCleanWorktree: boolean;
  mayWriteFiles: boolean;
  artifactRequired: boolean;
  globalSafe: boolean;
  bestTargetSurfaces: string[];
  notes: string;
  createdAt: string;
  updatedAt: string;
}

/** Editable form state for one browser-local custom prompt. */
interface CustomPromptDraft {
  name: string;
  desc: string;
  prompt: string;
  route: string;
  runnerHint: RunnerId | "any";
  requiresGh: boolean;
  requiresPrOrIssue: boolean;
  requiresLocalDiff: boolean;
  requiresUiApp: boolean;
  requiresDependencyFiles: boolean;
  requiresGoatFlowInstall: boolean;
  mayCheckoutBranch: boolean;
  requiresCleanWorktree: boolean;
  mayWriteFiles: boolean;
  artifactRequired: boolean;
  globalSafe: boolean;
  bestTargetSurfacesText: string;
  notes: string;
}

/** Route option shown in the custom-prompt editor dropdown. */
interface CustomPromptRouteOption {
  id: string;
  label: string;
  desc: string;
}

/** One boolean custom-prompt setting and its editor copy. */
interface CustomPromptFlagOption {
  field: keyof CustomPromptDraft;
  label: string;
  title: string;
}

/** Grouping for custom-prompt flags so related prerequisites render together. */
interface CustomPromptFlagGroup {
  id: "prerequisites" | "permissions" | "compatibility";
  label: string;
  flags: CustomPromptFlagOption[];
}

/** Validation message tied to a specific custom-prompt form field and anchor. */
interface CustomPromptValidationError {
  field: string;
  message: string;
  anchor: string;
}

// ---------------------------------------------------------------------------
// Skill quality types
// ---------------------------------------------------------------------------

type SkillQualityArtifactKind = "skill" | "shared-reference";
type SkillQualityRecommendation =
  | "keep-skill"
  | "consider-revision"
  | "consider-reclassifying"
  | "reference-playbook"
  | "retire"
  | "needs-human-review";
type SkillQualityMetricSeverity = "ok" | "warn" | "fail" | "n/a";

/** Dashboard mirror of a scored skill-quality artifact; paths stay project-relative. */
interface SkillQualityArtifact {
  id: string;
  name: string;
  path: string;
  kind: SkillQualityArtifactKind;
  source: string;
  mirrorPaths?: string[];
  missingMirrors?: string[];
}

/** One skill-quality metric row after subtype caps and severity mapping. */
interface SkillQualityMetric {
  metric: string;
  label: string;
  score: number;
  maxScore: number;
  severity: SkillQualityMetricSeverity;
  detail: string;
}

/** Lower-ranked subtype match shown when quality classification is ambiguous. */
interface ClassificationAlternative {
  subtype: string;
  score: number;
}

/** Applied skill-quality profile plus evidence for why that subtype won. */
interface ClassificationResult {
  detectedSubtype: string;
  /** 0-1: how strongly the detected subtype dominates alternatives. */
  confidence: number;
  alternatives: ClassificationAlternative[];
  reasoning: string[];
}

/** Full skill-quality report consumed by the Skills view and evaluate modal. */
interface SkillQualityReport {
  artifact: SkillQualityArtifact;
  totalScore: number;
  maxTotalScore: number;
  profileMax: number;
  subtype: string;
  detectedShape?: string;
  shapeConfidence?: number;
  shapeMismatch?: boolean;
  classification: ClassificationResult;
  recommendation: SkillQualityRecommendation;
  metrics: SkillQualityMetric[];
  composedFrom: string[];
  fitNotes: string[];
  prompt?: string;
}

/** One dashboard remediation tip generated from a skill-quality metric detail. */
interface SkillEvaluateTip {
  metric: string;
  severity: SkillQualityMetricSeverity;
  message: string;
}

/** Uploaded-skill evaluation result with metric-tied remediation tips. */
interface SkillEvaluateResult extends SkillQualityReport {
  tips: SkillEvaluateTip[];
}

/** One selectable quality-page prompt mode. */
interface QualityModeOption {
  id: string;
  label: string;
  desc: string;
  source: "api" | "preset" | "registry";
  presetId?: string | undefined;
  targetScope: string;
}

// ---------------------------------------------------------------------------
// Setup types
// ---------------------------------------------------------------------------

/** Detected command slots shown in the setup view. */
interface SetupCommands {
  test: string;
  lint: string;
  build: string;
  format: string;
}

/** Existing GOAT Flow artifacts detected in the selected project. */
type ExistingArtifactPresence = Record<
  "skills" | "lessons" | "footguns" | "config",
  boolean
>;

/**
 * What goat-flow content already exists in the selected project, as detected by `/api/setup/detect`.
 *
 * Extends the skills/lessons/footguns/config presence flags with how instruction files are scoped: `instructionsRepoWide` true means a root
 * instruction file (e.g. CLAUDE.md) is present, while `instructionsPathScoped` true means per-directory scoped instruction files were found.
 * Both can be true; both false means the project has no instruction file yet, which the setup view treats as bare.
 */
interface ExistingArtifacts extends ExistingArtifactPresence {
  instructionsRepoWide: boolean;
  instructionsPathScoped: boolean;
}

/** Aggregated setup-view detection data returned by `/api/setup/detect`. */
interface SetupData {
  languages: string[];
  frameworks: string[];
  commands: SetupCommands;
  agents: Partial<Record<RunnerId, boolean>>;
  existing: ExistingArtifacts;
  nonGoatFlow: string[];
}

// ---------------------------------------------------------------------------
// xterm.js minimal type declarations
// ---------------------------------------------------------------------------

/** Minimal xterm.js Terminal instance surface used by `app.ts`. */
interface XTermBufferLine {
  /** Return visible buffer text; optional trim matches xterm's public API. */
  translateToString(trimRight?: boolean): string;
}

/** Scrollback buffer facade used when collecting terminal output tails. */
interface XTermBuffer {
  length: number;
  /** Read one zero-based buffer row; missing rows occur after terminal resize/trim. */
  getLine(rowIndex: number): XTermBufferLine | undefined;
}

/** Minimal xterm.js terminal API; invariant: keep only methods used by dashboard scripts. */
interface XTermInstance {
  cols: number;
  rows: number;
  _addonFit?: FitAddonInstance;
  buffer: { active: XTermBuffer; normal: XTermBuffer; alternate: XTermBuffer };
  /** Attach the terminal to an already-rendered container element. */
  open(container: HTMLElement): void;
  /** Writes server output into xterm without mutating Alpine session state. */
  write(outputChunk: string): void;
  /** Release DOM/listener resources when a dashboard session closes. */
  dispose(): void;
  /** Move browser focus into the terminal input surface. */
  focus(): void;
  /** Report whether xterm has an active text selection for copy shortcuts. */
  hasSelection(): boolean;
  /** Return the selected terminal text for clipboard helpers. */
  getSelection(): string;
  /** Load the fit addon created from the separately injected xterm addon bundle. */
  loadAddon(addon: FitAddonInstance): void;
  /** Subscribe to user keystrokes so the dashboard can forward them to the backend session. */
  onData(callback: (data: string) => void): void;
  /** Subscribe to geometry changes so the backend PTY can be resized to match. */
  onResize(callback: (size: { cols: number; rows: number }) => void): void;
  /** Intercept keys before xterm consumes them; returning false stops xterm handling that event. */
  attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean): void;
}

/** Minimal xterm.js fit addon surface used by the dashboard. */
interface FitAddonInstance {
  /** Recompute terminal rows/cols from the current container geometry. */
  fit(): void;
}

// ---------------------------------------------------------------------------
// Alpine.js magic properties
// ---------------------------------------------------------------------------

/** Named Alpine refs exposed by `x-ref` on the current component tree. */
interface AlpineRefs {
  [key: string]: HTMLElement | undefined;
}

/** Alpine.js magic methods injected at runtime onto `x-data` objects. */
interface AlpineMagics<TData extends object = Record<string, unknown>> {
  /** Observe one reactive property; the callback runs after each change, not on the initial value. */
  $watch<K extends Extract<keyof TData, string>>(
    property: K,
    callback: (value: TData[K], oldValue: TData[K]) => void,
  ): void;
  /** Defer work until Alpine has flushed pending DOM updates, so measurements see the new layout. */
  $nextTick(callback?: () => void): Promise<void>;
  $refs: AlpineRefs;
}

// ---------------------------------------------------------------------------
// Window globals
// ---------------------------------------------------------------------------

/** Globals injected by the dashboard shell or bundled xterm.js scripts. */
interface Window {
  __GOAT_FLOW_REPORT__?: DashboardClientReport | null;
  __GOAT_FLOW_DEFAULT_PATH__?: string;
  __GOAT_FLOW_VERSION__?: string;
  __GOAT_FLOW_DASHBOARD_TOKEN__?: string;
  __GOAT_FLOW_AGENTS__?: SupportedAgent[];
  __GOAT_FLOW_RUNNER_IDS__?: string[];
  __GOAT_FLOW_PRESETS__?: Preset[];
  Terminal?: new (options: Record<string, unknown>) => XTermInstance;
  FitAddon?: { FitAddon: new () => FitAddonInstance };
}

/** Wire values from the authenticated GET. Null means the server had no measurement. */
type InstructionFileName = "AGENTS.md" | "CLAUDE.md";
type InstructionRecipient = "any" | "claude" | "codex";
/** A rubric category has a fixed weight and a null score when no check was assessable. */
interface InstructionCategory {
  id: string;
  name: string;
  weight: number;
  score: number | null;
}
/** One root file's availability, measurements and checks, including evidence for unverified outcomes. */
interface InstructionFileReport {
  file: InstructionFileName;
  state: "readable" | "missing" | "blank" | "unavailable";
  lines: number | null;
  estimatedTokens: number | null;
  score: number | null;
  incomplete: boolean;
  assessed: number;
  categories: (InstructionCategory & {
    passed: number;
    assessed: number;
    checks: {
      id: string;
      category: string;
      name: string;
      outcome: "pass" | "fail" | "unverified" | "inapplicable";
      evidence: string;
    }[];
  })[];
}
/** The selected project's scores, contributing files and review findings in display order. */
interface InstructionReport {
  score: number | null;
  contributors: InstructionFileName[];
  incomplete: boolean;
  categories: (InstructionCategory & { contributors: InstructionFileName[] })[];
  files: InstructionFileReport[];
  findings: {
    id: string;
    kind: "decision" | "stale" | "coverage" | "cleanup";
    file: InstructionFileName;
    title: string;
    anchor: string;
    evidence: string;
    impact: string;
    recommendation: string;
    verification: string;
  }[];
}
