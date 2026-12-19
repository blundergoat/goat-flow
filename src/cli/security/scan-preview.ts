/**
 * Describe one scan in full before anything starts, and bind that description to a digest a person can approve.
 *
 * Building a preview reads files only. It starts no process, opens no connection and writes nothing.
 * `security run` rebuilds the preview and continues only when its digest equals the approved one.
 */
import { realpathSync, statSync } from "node:fs";

import { readProjectTextFile } from "../project-file.js";
import {
  missingControls,
  SANDBOX_PATHS,
  workspaceFolder,
  workspaceProblem,
} from "./containment.js";
import {
  canonicalDigest,
  SCAN_LIMITS,
  type ScanLimits,
  type ScanMode,
  type ScannerName,
  type ScanState,
} from "./contract.js";
import { packedBranchRevision } from "./git-history.js";
import { selectScanFiles, type ScanSelection } from "./scan-snapshot.js";
import {
  loadTrustedRules,
  semgrepArguments,
  type TrustedRules,
} from "./semgrep-adapter.js";
import {
  discoverSemgrep,
  programDigest,
  type ScannerDiscovery,
  type TrustedProgram,
} from "./tool-discovery.js";

const MAX_GIT_REFERENCE_BYTES = 4096;

/** One preview request with the host facts captured once by the command. */
export interface PreviewRequest {
  projectPath: string;
  scopes: readonly string[];
  searchPath: string | undefined;
  platform: NodeJS.Platform;
  userId: number | undefined;
}

/** The project may be able to change rules from an unverified source. */
type RulesTrust = "PACKAGED" | "SCANNER-BUILT-IN" | "UNVERIFIED";

/**
 * Everything a person needs to judge one scan.
 * Invariant: `previewDigest` covers every other field, so any change to what would run needs a new approval.
 */
export interface ScanPreview {
  schemaVersion: "goat-flow.security-preview.v1";
  target: {
    root: string;
    mode: ScanMode;
    scope: readonly string[];
    snapshotDigest: string;
    /** Files copied for the scan; null for a history scan, which copies commits instead. */
    files: number | null;
    bytes: number;
    revision: string;
    dirtyState: "not-determined";
    /** Present only for a history scan. */
    history?: {
      head: string;
      refs: number;
      objectFiles: number;
      shallow: boolean;
      limits: Readonly<Record<string, number>>;
    };
  };
  scanner: {
    name: ScannerName;
    state: ScannerDiscovery["state"];
    path: string | null;
    version: string | null;
    installer: string | null;
    supportedVersions: string;
    problems: string[];
    programDigests: Readonly<Record<string, string>> | null;
    notHashed: string;
    arguments: readonly string[];
  };
  rules: {
    source: string;
    version: string | null;
    license: string;
    sha256: string | null;
    ruleIds: string[];
    languages: string[];
    trust: RulesTrust;
  };
  coverage: {
    languages: Readonly<Record<string, number>>;
    excluded: Readonly<Record<string, number>>;
    gitignoreConsulted: false;
  };
  effects: {
    connectivity: "offline-only";
    targetEffect: "read-only";
    targetControlledExecution: false;
    activeProbing: false;
    credentials: "none";
  };
  storage: {
    privateCopy: string;
    cleanup: string;
    reportDestination: "none";
  };
  limits: ScanLimits;
  decision: {
    execution: "runnable" | "execution-withheld";
    unmet: string[];
  };
  previewDigest: string;
}

/** Trusted inputs a Semgrep run needs, kept out of the printed preview. */
export interface SemgrepPlan {
  scanner: "semgrep";
  program: TrustedProgram;
  selection: ScanSelection;
  rules: TrustedRules;
  targetRoot: string;
}

/**
 * A printable preview beside the plan it describes.
 * Invariant: the plan holds exactly the files, rules and programs whose digests the preview shows.
 */
export interface PreviewResult<Plan> {
  preview: ScanPreview;
  /** Null when the scan must be withheld, so nothing can run from a rejected preview. */
  plan: Plan | null;
  /** State to report if a person asks to run a withheld preview. */
  blockedState: ScanState;
}

/**
 * Read the checked-out commit from Git's own files, because starting Git could run a program named in the project's configuration.
 * Error behavior: returns `unresolved` for a linked worktree or anything else it cannot read safely.
 *
 * @param targetRoot - real path of the selected project
 * @returns 40- or 64-character commit id, or `unresolved`
 */
export function readRevision(targetRoot: string): string {
  /** Read one small Git file through the bounded project reader. */
  const read = (path: string): string =>
    readProjectTextFile(targetRoot, path, MAX_GIT_REFERENCE_BYTES).trim();
  try {
    const head = read(".git/HEAD");
    const branch = /^ref: (refs\/heads\/[A-Za-z0-9._/-]+)$/u.exec(head)?.[1];
    let revision = head;
    if (branch !== undefined) {
      try {
        revision = read(`.git/${branch}`);
      } catch (error) {
        // A broken or unsafe loose ref still takes precedence over an older packed value.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT")
          return "unresolved";
        return packedBranchRevision(targetRoot, branch);
      }
    }
    return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(revision)
      ? revision
      : "unresolved";
  } catch {
    // A linked worktree can put HEAD outside the project. The preview can still identify the selected files by their snapshot digest.
    return "unresolved";
  }
}

/**
 * Resolve the selected project to one real folder.
 *
 * @param projectPath - folder the person named
 * @returns real absolute path used by every later check
 * @throws {Error} when the path is missing or is not a folder
 */
export function resolveTargetRoot(projectPath: string): string {
  try {
    if (statSync(projectPath).isDirectory()) return realpathSync(projectPath);
  } catch {
    // A missing or unreadable project gets the same message as a file.
  }
  throw new Error("The selected project must be an existing folder.");
}

/** Hash the three programs a Semgrep scan starts, or return null when there is no trusted program to hash. */
function programDigests(
  program: TrustedProgram | null,
): ScanPreview["scanner"]["programDigests"] {
  if (program === null) return null;
  return {
    entry: programDigest(program.entryPath),
    core: programDigest(program.corePath),
    interpreter: programDigest(program.interpreterPath),
  };
}

/**
 * Choose the state a blocked run reports, so an absent scanner is not confused with a refused one.
 *
 * @param state - what discovery found
 * @returns `unavailable` or `unsupported` as found, otherwise `withheld`
 */
export function blockedState(state: ScannerDiscovery["state"]): ScanState {
  if (state === "unavailable" || state === "unsupported") return state;
  return "withheld";
}

/** Sections every preview shares, whatever scanner or mode it describes. */
type SharedSections = Pick<
  ScanPreview,
  "schemaVersion" | "effects" | "storage" | "limits"
>;

/**
 * Build the sections that do not depend on the scanner: what the scan may touch, where its copy lives and its limits.
 * Invariant: a scanner may not widen any of these; every scan is offline, read-only and limited the same way.
 *
 * @returns preview sections shared by every scanner
 */
export function sharedSections(): SharedSections {
  return {
    schemaVersion: "goat-flow.security-preview.v1",
    effects: {
      connectivity: "offline-only",
      targetEffect: "read-only",
      targetControlledExecution: false,
      activeProbing: false,
      credentials: "none",
    },
    storage: {
      privateCopy: workspaceFolder(),
      cleanup:
        "The private copy is removed after the scan. A crash can leave it behind, and the next scan lists it.",
      reportDestination: "none",
    },
    limits: SCAN_LIMITS,
  };
}

/**
 * Decide whether a preview may run and bind every field to its digest.
 * Invariant: the top-level sections take one fixed order, whatever order a caller spread them in; keys inside a section keep their builder's order.
 *
 * @param body - complete preview without its decision or digest
 * @param unmet - initial reasons to withhold the scan, deduplicated before the Linux workspace check can add another reason
 * @returns the finished preview, runnable only when the final list of reasons is empty
 */
export function sealPreview(
  body: Omit<ScanPreview, "decision" | "previewDigest">,
  unmet: readonly string[],
): ScanPreview {
  // Check storage before hashing the decision. A path that becomes unusable after approval must also block the rebuilt preview.
  const reasons = [...new Set(unmet)];
  if (process.platform === "linux") {
    const problem = workspaceProblem(
      body.target.root,
      body.storage.privateCopy,
    );
    if (problem) reasons.push(problem);
  }
  const { schemaVersion, target, scanner, rules, coverage } = body;
  const decided = {
    schemaVersion,
    target,
    scanner,
    rules,
    coverage,
    effects: body.effects,
    storage: body.storage,
    limits: body.limits,
    decision: {
      execution:
        reasons.length === 0
          ? ("runnable" as const)
          : ("execution-withheld" as const),
      unmet: reasons,
    },
  };
  return { ...decided, previewDigest: canonicalDigest(decided) };
}

/**
 * Build the preview for one Semgrep scan without starting anything.
 * Invariant: unchanged inputs always give the same digest, so nothing time-dependent may enter the preview.
 *
 * @param request - project, scopes and the host facts captured by the command
 * @returns printable preview and, when every control is present, the plan a run may use
 * @throws {Error} when the project or a scope is unsafe, a limit is exceeded or the packaged rules fail their digest check
 */
export function buildScanPreview(
  request: PreviewRequest,
): PreviewResult<SemgrepPlan> {
  const targetRoot = resolveTargetRoot(request.projectPath);
  const selection = selectScanFiles(targetRoot, request.scopes);
  const rules = loadTrustedRules(targetRoot);
  const discovery = discoverSemgrep({ ...request, targetRoot });
  const { program, ...scanner } = discovery;
  const unmet = [
    ...missingControls(request.platform, request.userId),
    ...scanner.problems,
  ];
  // An empty selection can still be previewed, but a scan of nothing would look like a clean result.
  if (selection.files.length === 0)
    unmet.push("The scope holds no TypeScript, Python or PHP files.");
  const { content: _content, ...shownRules } = rules;
  const preview = sealPreview(
    {
      ...sharedSections(),
      target: {
        root: targetRoot,
        mode: "files",
        scope: selection.scopes,
        snapshotDigest: selection.digest,
        files: selection.files.length,
        bytes: selection.totalBytes,
        revision: readRevision(targetRoot),
        dirtyState: "not-determined",
      },
      scanner: {
        ...scanner,
        programDigests: programDigests(program),
        notHashed:
          "The scanner's other Python files are trusted by location only.",
        arguments: semgrepArguments(SANDBOX_PATHS.rules, SANDBOX_PATHS.source),
      },
      rules: shownRules,
      coverage: {
        languages: selection.languages,
        excluded: selection.excluded,
        gitignoreConsulted: false,
      },
    },
    unmet,
  );
  return {
    preview,
    plan:
      preview.decision.execution === "runnable" && program !== null
        ? { scanner: "semgrep", program, selection, rules, targetRoot }
        : null,
    blockedState: blockedState(discovery.state),
  };
}
