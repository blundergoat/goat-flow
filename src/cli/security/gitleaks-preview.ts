/**
 * Build the preview for one Gitleaks scan of selected files or of the repository's history, without starting anything.
 *
 * Files and history are separate scans with separate digests, so approving one never approves the other.
 * Gitleaks uses its built-in rules. A files preview counts any project settings files left out of the selection.
 */
import { realpathSync } from "node:fs";

import {
  missingControls,
  requireExecutableFile,
  SYSTEM_GIT,
} from "./containment.js";
import { SCAN_LIMITS, type GitleaksMode } from "./contract.js";
import {
  HISTORY_LIMITS,
  selectHistory,
  type HistorySelection,
} from "./git-history.js";
import { gitleaksArguments } from "./gitleaks-adapter.js";
import { discoverGitleaks } from "./gitleaks-discovery.js";
import {
  blockedState,
  readRevision,
  resolveTargetRoot,
  sealPreview,
  sharedSections,
  type PreviewRequest,
  type PreviewResult,
  type ScanPreview,
} from "./scan-preview.js";
import { selectScanFiles, type ScanSelection } from "./scan-snapshot.js";
import { programDigest, replaceableByOthers } from "./tool-discovery.js";

/** What one Gitleaks scan copies: the selected files, or the repository's refs and objects. */
type GitleaksSource =
  | { mode: "files"; selection: ScanSelection }
  | { mode: "history"; history: HistorySelection };

/** Trusted inputs a Gitleaks run needs, kept out of the printed preview. */
export interface GitleaksPlan {
  scanner: "gitleaks";
  programPath: string;
  source: GitleaksSource;
  targetRoot: string;
}

/** What one mode contributes to the preview: its target section, exclusions, extra programs and unmet controls. */
interface ModeDetails {
  target: ScanPreview["target"];
  excluded: Readonly<Record<string, number>>;
  extraDigests: Record<string, string>;
  unmet: string[];
  source: GitleaksSource;
}

/** Hash the system Git, or explain why a history scan may not start it. */
function systemGit(): { digest: string | null; problem: string | null } {
  try {
    requireExecutableFile(SYSTEM_GIT);
    const path = realpathSync(SYSTEM_GIT);
    const replaceable = replaceableByOthers(path, 0);
    // A Git executable that another user can replace cannot be part of an approved history scan.
    return replaceable === null
      ? { digest: programDigest(path), problem: null }
      : { digest: null, problem: `${replaceable}, so Git cannot be trusted.` };
  } catch {
    // If the Git executable is missing, linked or unreadable, the preview lists the problem and blocks the history scan.
    return {
      digest: null,
      problem: `History scans need a regular executable file at ${SYSTEM_GIT}. Links are unsupported.`,
    };
  }
}

/** Describe a files scan: the selected files, with Gitleaks settings files left out and counted. */
function filesDetails(
  targetRoot: string,
  scopes: readonly string[],
): ModeDetails {
  const selection = selectScanFiles(
    targetRoot,
    scopes,
    SCAN_LIMITS,
    "gitleaks",
  );
  return {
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
    excluded: selection.excluded,
    extraDigests: {},
    // An empty selection can still be previewed, but a scan of nothing would look like a clean result.
    unmet: selection.files.length === 0 ? ["The scope holds no files."] : [],
    source: { mode: "files", selection },
  };
}

/** Describe a history scan: every ref and object file in the project's own repository, and the Git that will read them. */
function historyDetails(targetRoot: string): ModeDetails {
  const history = selectHistory(targetRoot);
  const git = systemGit();
  // List Git problems alongside missing commits so the user can address both before requesting a new preview.
  const unmet = git.problem === null ? [] : [git.problem];
  // A detached HEAD can still name a commit after all branches and tags have gone.
  if (history.refCount === 0 && history.head.startsWith("ref: "))
    unmet.push("The repository has no commits to scan.");
  return {
    target: {
      root: targetRoot,
      mode: "history",
      // A history preview measures Git objects. An empty file scope here does not mean the repository is empty.
      scope: [],
      snapshotDigest: history.digest,
      files: null,
      bytes: history.objectBytes,
      revision: readRevision(targetRoot),
      dirtyState: "not-determined",
      history: {
        head: history.head,
        refs: history.refCount,
        objectFiles: history.objects.length,
        shallow: history.shallow,
        limits: HISTORY_LIMITS,
      },
    },
    excluded: {},
    // If Git failed inspection, the preview includes the reason and makes no claim about its contents.
    extraDigests: git.digest === null ? {} : { git: git.digest },
    unmet,
    source: { mode: "history", history },
  };
}

/**
 * Build the preview for one Gitleaks scan without starting anything.
 * Invariant: unchanged inputs always give the same digest, and a files preview never shares a digest with a history preview.
 *
 * @param request - project, scopes and the host facts captured by the command
 * @param mode - `files` for the selected scopes, `history` for every commit reachable from the repository's refs
 * @returns a printable preview and a plan only for a runnable scan. A null plan leaves the user with the reasons execution was withheld.
 * @throws {Error} when the project, a scope or the repository is unsafe, or a limit is exceeded
 */
export function buildGitleaksPreview(
  request: PreviewRequest,
  mode: GitleaksMode,
): PreviewResult<GitleaksPlan> {
  const targetRoot = resolveTargetRoot(request.projectPath);
  const details =
    mode === "files"
      ? filesDetails(targetRoot, request.scopes)
      : historyDetails(targetRoot);
  const { program, ...scanner } = discoverGitleaks({ ...request, targetRoot });
  // When discovery refuses a program, the preview can explain why but cannot identify approved scanner or rule bytes.
  const digest = program === null ? null : programDigest(program.programPath);
  const preview = sealPreview(
    {
      ...sharedSections(),
      target: details.target,
      scanner: {
        ...scanner,
        // Without a scanner digest there is no program set the reviewer can approve.
        programDigests:
          digest === null
            ? null
            : { gitleaks: digest, ...details.extraDigests },
        notHashed:
          mode === "files"
            ? "Nothing: Gitleaks is one program."
            : "The helper programs Git starts from /usr are trusted by owner and location only.",
        arguments: gitleaksArguments(mode),
      },
      rules: {
        source: "gitleaks-built-in",
        version: scanner.version,
        license: "MIT",
        // The rules are compiled into the program, so the program's digest is the rules' digest.
        sha256: digest,
        // The built-in rules have no separate rule or language inventory in this preview.
        ruleIds: [],
        languages: [],
        trust: "SCANNER-BUILT-IN",
      },
      coverage: {
        languages: {},
        excluded: details.excluded,
        gitignoreConsulted: false,
      },
    },
    [
      ...missingControls(request.platform, request.userId),
      ...scanner.problems,
      ...details.unmet,
    ],
  );
  return {
    preview,
    // The CLI can show a blocked preview, but `run` needs both a runnable decision and a known scanner.
    plan:
      preview.decision.execution === "runnable" && program !== null
        ? {
            scanner: "gitleaks",
            programPath: program.programPath,
            source: details.source,
            targetRoot,
          }
        : null,
    blockedState: blockedState(scanner.state),
  };
}
