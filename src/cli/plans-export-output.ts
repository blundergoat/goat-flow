/**
 * Render the JSON or Markdown a plan author requests through `plans export`.
 *
 * Scrub recognized credential patterns before previewing or writing the exported text.
 * Check every destination before writing so known collisions or unsafe paths cannot overwrite source milestones.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, parse, resolve, sep } from "node:path";
import { PlansExportInputError } from "./plans-export-input-error.js";
import { scrubDurableText } from "./evidence/redaction.js";
import {
  renderActualLine,
  renderEffortLine,
  renderForecastBasisLine,
  renderForecastRangeLine,
  type PlanExportEffort,
} from "./plans-effort.js";
import type { PlanExportRecord } from "./plans-export.js";
import type { PlanForecastContext } from "./plans-forecast-context.js";

/**
 * Decode a saved JSON section before scrubbing so escaped credential text cannot survive in a portable forecast record.
 * Preserve the author's original formatting when decoded values need no redaction; malformed JSON receives the readable-text scrubbing fallback.
 */
function redactForecastRecordSection(section: string): string {
  const fence = section.match(
    /^(`{3,}|~{3,})json[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*$/u,
  );
  // An incomplete pasted section remains available for repair through the existing readable-text redaction boundary.
  if (!fence) return scrubDurableText(section);
  try {
    const parsed: unknown = JSON.parse(fence[2] ?? "");
    const normalized = JSON.stringify(parsed, null, 2);
    const redacted = scrubDurableText(
      JSON.stringify(
        parsed,
        (_key, field: unknown) =>
          typeof field === "string" ? scrubDurableText(field) : field,
        2,
      ),
    );
    // Re-emit decoded JSON only when scrubbing changed a value; otherwise preserve the author's source representation.
    if (redacted === normalized) return scrubDurableText(section);
    return `${fence[1]}json\n${redacted}\n${fence[1]}`;
  } catch {
    // A pasted record with a missing comma cannot be decoded; keep its repair context and scrub recognizable text patterns.
    return scrubDurableText(section);
  }
}

/**
 * Scrub strings in parsed forecast records and rejected raw text before the author previews or shares an export.
 */
function redactForecastContext(
  context: PlanForecastContext,
): PlanForecastContext {
  const serialized = JSON.stringify(context, (_key, field: unknown) =>
    typeof field === "string" ? scrubDurableText(field) : field,
  );
  const redacted = JSON.parse(serialized) as PlanForecastContext; // -- rationale: string-to-string scrubbing preserves the parsed JSON shape and numbers.
  return {
    ...redacted,
    recordSections: context.recordSections.map(redactForecastRecordSection),
  };
}

/**
 * Keep authored forecast sections in Markdown even when invalid; method declarations render separately in the header.
 */
function renderForecastContext(
  context: PlanForecastContext | undefined,
): string[] {
  // Older plans have no forecast history section to add to their Markdown export.
  if (!context) return [];
  return [
    ...context.recordSections.flatMap((section) => [
      "",
      "## Forecast records",
      "",
      section,
      "",
    ]),
  ];
}

/**
 * Scrub the optional explanations nested inside effort metadata before a preview or file export.
 * Numeric estimates stay unchanged, while absent Actuals or forecast bands remain absent for users.
 *
 * @param effort - parsed effort data whose explanations may contain pasted credentials
 * @returns export-safe effort data with every user-authored explanation scrubbed
 */
function redactExportEffort(effort: PlanExportEffort): PlanExportEffort {
  // An absent Actual is normal before work finishes, so the export keeps that field absent.
  const redactedActual = effort.actual
    ? {
        ...effort.actual,
        reason: scrubDurableText(effort.actual.reason),
      }
    : undefined;

  // A missing forecast band means the author supplied one point estimate, not incomplete data.
  const redactedForecastRange = effort.forecastRange
    ? {
        ...effort.forecastRange,
        // The optional rationale is user-authored, so pasted tokens receive the shared redaction.
        ...(effort.forecastRange.rationale !== undefined && {
          rationale: scrubDurableText(effort.forecastRange.rationale),
        }),
      }
    : undefined;

  // Forecast provenance may contain pasted issue text, so exports scrub it like rationale text.
  const redactedForecastBasis = effort.forecastBasis
    ? {
        ...effort.forecastBasis,
        source: scrubDurableText(effort.forecastBasis.source),
      }
    : undefined;

  return {
    ...effort,
    ...(redactedActual && { actual: redactedActual }),
    ...(redactedForecastBasis && { forecastBasis: redactedForecastBasis }),
    ...(redactedForecastRange && { forecastRange: redactedForecastRange }),
  };
}

/**
 * Scrub every user-authored string before it can reach stdout or a generated file.
 *
 * @param record - parsed milestone whose text fields may hold tokens or secrets
 * @returns the same record shape with readable text scrubbed; numeric effort fields remain unchanged
 */
export function redactPlanExportRecord(
  record: PlanExportRecord,
): PlanExportRecord {
  return {
    ...record,
    sourceFile: scrubDurableText(record.sourceFile),
    title: scrubDurableText(record.title),
    status: scrubDurableText(record.status),
    statusReason: scrubDurableText(record.statusReason),
    dependencies: scrubDurableText(record.dependencies),
    ...(record.lane !== undefined && {
      lane: scrubDurableText(record.lane),
    }),
    objective: scrubDurableText(record.objective),
    scopeMarkdown: scrubDurableText(record.scopeMarkdown),
    boundaryMarkdown: scrubDurableText(record.boundaryMarkdown),
    taskMarkdown: scrubDurableText(record.taskMarkdown),
    timingReceiptMarkdown: scrubDurableText(record.timingReceiptMarkdown),
    ...(record.timingReceipt && {
      timingReceipt: {
        ...record.timingReceipt,
        segments: record.timingReceipt.segments.map((segment) => ({
          ...segment,
          id: scrubDurableText(segment.id),
        })),
      },
    }),
    tasks: record.tasks.map((task) => ({
      ...task,
      text: scrubDurableText(task.text),
    })),
    testingGateItems: record.testingGateItems.map((item) => ({
      ...item,
      text: scrubDurableText(item.text),
    })),
    midProofMarkdown: scrubDurableText(record.midProofMarkdown),
    midProofItems: record.midProofItems.map((item) => ({
      ...item,
      text: scrubDurableText(item.text),
    })),
    exitCriteriaItems: record.exitCriteriaItems.map((item) => ({
      ...item,
      text: scrubDurableText(item.text),
    })),
    verificationMarkdown: scrubDurableText(record.verificationMarkdown),
    exitCriteriaMarkdown: scrubDurableText(record.exitCriteriaMarkdown),
    stopMarkdown: scrubDurableText(record.stopMarkdown),
    // Parse warnings can echo malformed user text, so previews scrub them before they reach a terminal or generated file.
    warnings: record.warnings.map((warning) => scrubDurableText(warning)),
    // Effort numbers are safe to preserve, while nested author explanations need redaction.
    ...(record.effort && {
      effort: redactExportEffort(record.effort),
    }),
    ...(record.forecastContext && {
      forecastContext: redactForecastContext(record.forecastContext),
    }),
  };
}

/** Convert a redacted source label into a portable generated Markdown filename. */
function markdownExportFilename(sourceFile: string): string {
  return sourceFile.replace(/[^A-Za-z0-9._-]+/gu, "-");
}

/** Render the optional effort metadata shared by legacy and current milestones. */
function renderEffortMetadata(record: PlanExportRecord): string[] {
  const lines: string[] = [];
  // The headline forecast is the first effort detail a reader needs.
  if (record.effort) {
    lines.push(renderEffortLine(record.effort));
  }
  // A supplied basis appears before its derived range so readers see inputs before output.
  if (record.effort?.forecastBasis) {
    lines.push(renderForecastBasisLine(record.effort.forecastBasis));
  }
  // The range shows the reader how much variation surrounds the likely estimate.
  if (record.effort?.forecastRange) {
    lines.push(renderForecastRangeLine(record.effort.forecastRange));
  }
  // Actual effort appears after the forecast so readers can compare planned and recorded work.
  if (record.effort?.actual) {
    lines.push(renderActualLine(record.effort.actual));
  }
  // Administrative time remains hidden when the milestone author supplied no estimate.
  if (record.planAdminEstimate?.estimateMinutes !== undefined) {
    lines.push(
      `**Plan/admin overhead:** ${record.planAdminEstimate.estimateMinutes} min other`,
    );
  }
  return lines;
}

/** Substitute the export placeholder only when a source field is empty. */
function providedOrMissing(fieldText: string, missingText: string): string {
  return fieldText.length > 0 ? fieldText : missingText;
}

/**
 * Render one milestone as an issue-ready Markdown body without posting it remotely.
 *
 * @param record - already-redacted milestone; absent sections render as placeholders so readers can see the missing context
 * @returns the complete Markdown body for that milestone
 */
export function renderPlanExportMarkdown(record: PlanExportRecord): string {
  const missingText = "_Not provided in the source milestone._";
  const lines = [
    `# ${record.title}`,
    "",
    `**Status:** ${record.status}`,
    ...(record.statusReason
      ? [`**Status reason:** ${record.statusReason}`]
      : []),
    `**Depends on:** ${providedOrMissing(record.dependencies, "none declared")}`,
    ...(record.lane === undefined
      ? []
      : [record.lane === "" ? "**Lane:**" : `**Lane:** ${record.lane}`]),
    ...renderEffortMetadata(record),
    ...(record.forecastContext?.declaredMethods.map(
      (method) => `**Forecast method:** ${method}`,
    ) ?? []),
    `**Objective:** ${providedOrMissing(record.objective, missingText)}`,
    "",
    ...(record.timingReceiptMarkdown
      ? ["## Timing Receipt", "", record.timingReceiptMarkdown, ""]
      : []),
    ...renderForecastContext(record.forecastContext),
    "## Scope",
    "",
    providedOrMissing(record.scopeMarkdown, missingText),
    "",
    "## Boundary Notes",
    "",
    providedOrMissing(record.boundaryMarkdown, missingText),
    "",
    "## Tasks",
    "",
    providedOrMissing(record.taskMarkdown, missingText),
    "",
    "## Proof",
    "",
    providedOrMissing(record.verificationMarkdown, missingText),
    "",
    "## Mid-implementation proof",
    "",
    providedOrMissing(record.midProofMarkdown, missingText),
    "",
    "## Exit Criteria",
    "",
    providedOrMissing(record.exitCriteriaMarkdown, missingText),
    "",
    "## Stop / rescope",
    "",
    providedOrMissing(record.stopMarkdown, missingText),
  ];

  // Partial milestones surface warnings so issue readers do not mistake missing gates for approval.
  if (record.warnings.length > 0) {
    lines.push(
      "",
      "## Export Warnings",
      "",
      ...record.warnings.map((warning) => `- ${warning}`),
    );
  }
  return lines.join("\n");
}

/**
 * Refuse implicit regeneration when any generated destination already exists; it throws on the first collision so nothing is part-written.
 *
 * @throws {PlansExportInputError} when a generated destination already exists
 */
function assertOutputPathsAvailable(
  outputPaths: string[],
  shouldForce: boolean,
): void {
  // Explicit force is the only signal that existing generated exports may be replaced.
  if (shouldForce) return;
  const existingOutputPath = outputPaths.find((path) => existsSync(path));

  // Preserving the first collision prevents partial writes and protects user edits.
  if (existingOutputPath) {
    throw new PlansExportInputError(
      `Export output already exists: ${existingOutputPath}. Pass --force to regenerate it.`,
    );
  }
}

/**
 * Require every export destination to be a single-link regular file or absent before writing.
 *
 * Force still refuses symlinks, hard links and directories that redirect a generated filename.
 * Known unsafe destinations stop the export before any files are written.
 *
 * @throws PlansExportInputError when a destination is unreadable, redirected, shared, or not a regular file
 */
function assertWritableDestinations(outputPaths: string[]): void {
  // Every requested export must be safe before the command writes the first artifact.
  for (const outputPath of outputPaths) {
    let destinationStats;
    try {
      destinationStats = lstatSync(outputPath);
    } catch (error) {
      // Example: the user chose a new filename, so the missing destination is safe to create.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw new PlansExportInputError(
        `Cannot inspect export output ${outputPath} before writing.`,
      );
    }
    // A symlink, directory, or shared hard link could redirect or split the user's export unexpectedly.
    if (!destinationStats.isFile() || destinationStats.nlink !== 1) {
      throw new PlansExportInputError(
        `Export output must be a single-link regular file or absent: ${outputPath}. Move the conflicting path before exporting.`,
      );
    }
  }
}

/**
 * Require every existing export-directory component to be a real directory; it throws on a symlink or file where a directory must be.
 *
 * @throws {PlansExportInputError} when an existing path component cannot be inspected or is not a real directory
 */
function assertRealDirectoryPathOrAbsent(
  directoryPath: string,
  outputLabel: string,
): void {
  const absoluteDirectoryPath = resolve(directoryPath);
  const rootPath = parse(absoluteDirectoryPath).root;
  const pathComponents = absoluteDirectoryPath
    .slice(rootPath.length)
    .split(sep)
    .filter(Boolean);
  let inspectedPath = rootPath;

  // Each existing parent must be a real directory before recursive creation can continue safely.
  for (const component of pathComponents) {
    inspectedPath = join(inspectedPath, component);
    let componentStats;
    try {
      componentStats = lstatSync(inspectedPath);
    } catch (error) {
      // Example: the user named a new export folder, so its first missing component can be created with all descendants.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw new PlansExportInputError(
        `Cannot inspect ${outputLabel} path component ${inspectedPath} before writing.`,
      );
    }
    // A file or symlink in the path means the export would not land in the directory the user selected.
    if (!componentStats.isDirectory()) {
      throw new PlansExportInputError(
        `${outputLabel} must be a real directory or absent at every existing path component: ${inspectedPath}. Move the conflicting path before exporting.`,
      );
    }
  }
}

/**
 * Reject filename sanitization or redaction collisions before any export is written.
 * Throws when two milestones resolve to one destination, so no partial bundle lands.
 *
 * @throws {PlansExportInputError} when two milestones resolve to the same export filename
 */
function assertUniqueOutputPaths(outputPaths: string[]): void {
  const uniqueOutputPaths = new Set(outputPaths);
  // One destination per milestone prevents later exports from overwriting earlier ones in the same run.
  if (uniqueOutputPaths.size === outputPaths.length) return;
  throw new PlansExportInputError(
    "Multiple milestones resolve to the same export filename after redaction and sanitization. Rename the source milestone files before exporting.",
  );
}

/**
 * Reject any existing destination that resolves to one of the source milestones; it throws rather than let an export overwrite its own input.
 *
 * @throws {PlansExportInputError} when an output cannot be inspected or resolves to a source milestone
 */
function assertOutputPathsDoNotAliasSources(
  outputPaths: string[],
  sourceFiles: readonly string[],
  sourceDirectory: string,
): void {
  const sourcePaths = new Set(
    sourceFiles.map((sourceFile) =>
      realpathSync(resolve(sourceDirectory, sourceFile)),
    ),
  );
  const aliasedPath = outputPaths.find((outputPath) => {
    try {
      return sourcePaths.has(realpathSync(outputPath));
    } catch (error) {
      // Example: a new export filename does not resolve yet and therefore cannot point back to the source milestone.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw new PlansExportInputError(
        `Cannot inspect export output ${outputPath} for source aliasing.`,
      );
    }
  });
  // No alias means the generated output cannot overwrite a milestone the user is exporting.
  if (!aliasedPath) return;
  throw new PlansExportInputError(
    `Export --output would overwrite source milestone ${aliasedPath}. Choose a separate export destination.`,
  );
}

/**
 * Writes one Markdown file per milestone, but only after every destination has passed its collision checks.
 * Known collisions and unsafe destinations throw before writing; later filesystem failures can still interrupt an export.
 *
 * @param records - milestones to write, already redacted
 * @param outputDirectory - directory the user passed to `--output`
 * @param shouldForce - whether the user opted into overwriting files that already exist
 * @param sourceDirectory - selected plan directory whose milestones must remain read-only
 * @param sourceFiles - original unredacted milestone names used only for overwrite protection
 * @returns the paths written, so the caller can report them back to the user
 */
export function writeMarkdownExports(
  records: PlanExportRecord[],
  outputDirectory: string,
  shouldForce: boolean,
  sourceDirectory: string,
  sourceFiles: readonly string[],
): string[] {
  // No existing ancestor may redirect output outside the requested logical tree.
  assertRealDirectoryPathOrAbsent(outputDirectory, "Markdown --output");
  const outputPaths = records.map((record) =>
    join(outputDirectory, markdownExportFilename(record.sourceFile)),
  );
  assertUniqueOutputPaths(outputPaths);
  assertOutputPathsDoNotAliasSources(outputPaths, sourceFiles, sourceDirectory);
  assertOutputPathsAvailable(outputPaths, shouldForce);
  assertWritableDestinations(outputPaths);
  mkdirSync(outputDirectory, { recursive: true });

  // Each milestone stays independent so future issue adapters can consume one body at a time.
  for (const [index, record] of records.entries()) {
    const outputPath = outputPaths[index];

    // A mapped destination always exists because outputPaths was built from the same records.
    if (!outputPath) continue;
    writeFileSync(outputPath, `${renderPlanExportMarkdown(record)}\n`, "utf-8");
  }
  return outputPaths;
}

/**
 * Writes one JSON array, preserving any existing file unless the user passed force.
 * It throws before writing when the destination is taken or would alias a source milestone.
 *
 * @param records - milestones to serialise, already redacted
 * @param outputPath - file the user passed to `--output`
 * @param shouldForce - whether the user opted into overwriting an existing file
 * @param sourceDirectory - selected plan directory whose milestones must remain read-only
 * @param sourceFiles - original unredacted milestone names used only for overwrite protection
 * @returns the path written, so the caller can report it back to the user
 * @throws {PlansExportInputError} when the output path is a directory, is already taken without force, aliases a source milestone, or a destination
 *   or path component is unreadable, redirected, shared or not the expected type
 */
export function writeJsonExport(
  records: PlanExportRecord[],
  outputPath: string,
  shouldForce: boolean,
  sourceDirectory: string,
  sourceFiles: readonly string[],
): string[] {
  // A directory passed as a JSON filename cannot hold the single artifact the user requested.
  if (existsSync(outputPath) && statSync(outputPath).isDirectory()) {
    throw new PlansExportInputError(
      `JSON --output must be a file: ${outputPath}.`,
    );
  }
  assertRealDirectoryPathOrAbsent(dirname(outputPath), "JSON --output parent");
  assertOutputPathsDoNotAliasSources(
    [outputPath],
    sourceFiles,
    sourceDirectory,
  );
  assertOutputPathsAvailable([outputPath], shouldForce);
  assertWritableDestinations([outputPath]);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(records, null, 2)}\n`, "utf-8");
  return [outputPath];
}
