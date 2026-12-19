/**
 * Verify that literal `goat-flow` invocations in shipped skill and setup Markdown
 * parse cleanly against `parseCLIArgs` without executing any Markdown content.
 *
 * Keeps placeholders, shell expressions, wrappers, and pinned ambiguous prose
 * fragments explicitly visible in a reconciled deferral list instead of claiming
 * full coverage over non-literal guidance.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { parseCLIArgs } from "../../src/cli/cli-parser.js";
import type { CLIArgs } from "../../src/cli/cli-types.js";

const PROJECT_ROOT = resolve(import.meta.dirname, "..", "..");
const SHIPPED_GUIDANCE_ROOTS = ["workflow/skills", "workflow/setup"] as const;
const SHELL_FENCE_LANGUAGES = new Set([
  "",
  "sh",
  "bash",
  "zsh",
  "shell",
  "console",
]);

const DIRECT_COMMAND_PATTERN = /^goat-flow(?:\s|$)/u;
const WRAPPER_COMMAND_PATTERN =
  /^(?:npx\s+(?:--\S+\s+)*(?:--\s+)?(?:@blundergoat\/)?goat-flow(?:@\S+)?|node\s+--import\s+tsx\s+src\/cli\/cli\.ts)(?:\s|$)/u;
const QUOTED_OUTPUT_PATTERN = /^goat-flow\s+v\d+\.\d+/u;
const PLACEHOLDER_PATTERN =
  /\{[A-Za-z0-9._|-]+\}|\[[^\]]+\]|(?:\s|^)\.\.\.(?:\s|$)|<[A-Za-z0-9._|-]+>/u;
const PLACEHOLDER_TOKEN_PATTERN = /\{[A-Za-z0-9._|-]+\}|<[A-Za-z0-9._|-]+>/gu;
const SHELL_EXPRESSION_PATTERN = /&&|\|\||[|;&]|[<>]|\$\(|\$[A-Za-z_]|\\\s*$/u;

type InvocationKind = "inline" | "fenced";
type DeferralReason =
  "placeholder" | "shell-expression" | "wrapper" | "ambiguous-fragment";
type ExclusionReason = "prose-bare-executable" | "quoted-output";

/** One Markdown document path and its raw UTF-8 text queued for command extraction. */
interface MarkdownDocument {
  file: string;
  content: string;
}

/** One raw `goat-flow` or wrapper snippet extracted with its file, heading, and Markdown form. */
interface ExtractedInvocation {
  file: string;
  heading: string;
  kind: InvocationKind;
  raw: string;
}

/** Literal `goat-flow` invocation accepted by `parseCLIArgs` without executing dispatch. */
interface AcceptedInvocation extends ExtractedInvocation {
  command: CLIArgs["command"];
  parsed: CLIArgs;
}

/** Literal `goat-flow` invocation rejected by `parseCLIArgs`, retaining its parser diagnostic. */
interface RejectedInvocation extends ExtractedInvocation {
  error: string;
}

/** Non-literal invocation kept out of `parseCLIArgs` so manual review scope stays explicit. */
interface DeferredInvocation extends ExtractedInvocation {
  reason: DeferralReason;
  note?: string;
}

/** Prose or version-output mention starting with `goat-flow` that is not a command invocation. */
interface ExcludedMention extends ExtractedInvocation {
  reason: ExclusionReason;
}

/** Location-scoped exemption for a prose fragment that names a command mode without required positionals. */
interface PinnedAmbiguousFragment {
  file: string;
  heading: string;
  raw: string;
  note: string;
}

/** Reconciled summary of every extracted invocation across a set of Markdown documents. */
interface ShippedCommandReport {
  filesScanned: number;
  candidates: ExtractedInvocation[];
  accepted: AcceptedInvocation[];
  rejected: RejectedInvocation[];
  deferred: DeferredInvocation[];
  excluded: ExcludedMention[];
  unmatchedPins: PinnedAmbiguousFragment[];
}

/**
 * Explicit location-pinned prose fragments that omit a required positional argument
 * while naming a command mode in explanatory text. Any identical omission outside
 * the pinned file and heading is still rejected by `parseCLIArgs`.
 */
const PINNED_AMBIGUOUS_FRAGMENTS: readonly PinnedAmbiguousFragment[] = [
  {
    file: "workflow/skills/goat-plan/references/milestone-examples.md",
    heading: "Concise narrative and specific tasks",
    raw: "goat-flow plans check --strict",
    note: "Prose sentence naming the strict check mode without <plan-path>; runnable invocations in the same file pass .goat-flow/plans/<active>.",
  },
];

/**
 * Recursively collect Markdown files under a directory in deterministic sorted order.
 */
function walkMarkdownFiles(dirPath: string): string[] {
  const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkMarkdownFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      files.push(relative(PROJECT_ROOT, fullPath).replaceAll("\\", "/"));
    }
  }
  return files;
}

/**
 * Strip a trailing unquoted shell `# ...` comment from a fenced shell line.
 */
function stripTrailingShellComment(line: string): string {
  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote === null && (char === "'" || char === '"')) {
      quote = char;
      continue;
    }
    if (quote === char) {
      quote = null;
      continue;
    }
    if (
      quote === null &&
      char === "#" &&
      (index === 0 || /\s/u.test(line[index - 1] ?? ""))
    ) {
      return line.slice(0, index).trim();
    }
  }
  return line.trim();
}

/**
 * Parse a Markdown fence opening delimiter (backticks or tildes) and its language tag.
 * Rejects backtick lines whose info string contains another backtick so single-line
 * triple-backtick inline spans are not mistaken for fenced code blocks.
 */
function parseFenceOpening(
  line: string,
): { char: string; length: number; language: string } | null {
  const backtickMatch = /^\s*(`{3,})([^`]*)$/u.exec(line);
  if (backtickMatch) {
    const info = backtickMatch[2].trim().split(/\s+/u)[0] ?? "";
    return {
      char: "`",
      length: backtickMatch[1].length,
      language: info.toLowerCase(),
    };
  }
  const tildeMatch = /^\s*(~{3,})(.*)$/u.exec(line);
  if (!tildeMatch) return null;
  const info = tildeMatch[2].trim().split(/\s+/u)[0] ?? "";
  return {
    char: "~",
    length: tildeMatch[1].length,
    language: info.toLowerCase(),
  };
}

/**
 * Check whether a line closes the currently open Markdown code fence.
 */
function isFenceClosing(line: string, char: string, length: number): boolean {
  const trimmed = line.trim();
  if (trimmed.length < length) return false;
  for (const current of trimmed) {
    if (current !== char) return false;
  }
  return true;
}

/**
 * Check whether a trimmed snippet begins with `goat-flow` or a recognized wrapper.
 */
function isRelevantSnippet(trimmed: string): boolean {
  return (
    DIRECT_COMMAND_PATTERN.test(trimmed) ||
    WRAPPER_COMMAND_PATTERN.test(trimmed)
  );
}

/**
 * Extract inline code spans (including spans wrapped across lines) from one non-fenced paragraph.
 */
function extractParagraphInlineSpans(
  file: string,
  heading: string,
  paragraphLines: readonly string[],
): ExtractedInvocation[] {
  const paragraph = paragraphLines.join("\n");
  const results: ExtractedInvocation[] = [];
  let cursor = 0;

  while (cursor < paragraph.length) {
    if (paragraph[cursor] !== "`") {
      cursor += 1;
      continue;
    }
    let ticks = 1;
    while (paragraph[cursor + ticks] === "`") {
      ticks += 1;
    }
    const delimiter = "`".repeat(ticks);
    const closeIndex = findClosingBackticks(paragraph, cursor + ticks, ticks);
    if (closeIndex === -1) {
      cursor += ticks;
      continue;
    }
    const collapsed = paragraph
      .slice(cursor + ticks, closeIndex)
      .replaceAll(/\s+/gu, " ")
      .trim();
    if (isRelevantSnippet(collapsed)) {
      results.push({ file, heading, kind: "inline", raw: collapsed });
    }
    cursor = closeIndex + delimiter.length;
  }
  return results;
}

/**
 * Locate the next exact-length run of backticks closing an inline code span.
 */
function findClosingBackticks(
  text: string,
  startIndex: number,
  expectedLength: number,
): number {
  let index = startIndex;
  while (index < text.length) {
    if (text[index] !== "`") {
      index += 1;
      continue;
    }
    let runLength = 1;
    while (text[index + runLength] === "`") {
      runLength += 1;
    }
    if (runLength === expectedLength) {
      return index;
    }
    index += runLength;
  }
  return -1;
}

/**
 * Extract inline spans and fenced shell lines invoking `goat-flow` from one Markdown document.
 *
 * Tracks fence state explicitly because illustrative `markdown` and `yaml` fences contain prose
 * and quoted snippets that must not be parsed as shell commands, and buffers non-fenced lines by
 * paragraph so inline code spans wrapped across line breaks still resolve under their owning heading.
 */
function extractMarkdownInvocations(
  file: string,
  content: string,
): ExtractedInvocation[] {
  const lines = content.split(/\r?\n/u);
  const extracted: ExtractedInvocation[] = [];
  let heading = "(top)";
  let fence: { char: string; length: number; language: string } | null = null;
  let paragraphLines: string[] = [];

  /** Flush buffered non-fenced lines into inline span matches so headings and fences stay isolated; returns nothing. */
  const flushParagraph = (): void => {
    if (paragraphLines.length === 0) return;
    extracted.push(
      ...extractParagraphInlineSpans(file, heading, paragraphLines),
    );
    paragraphLines = [];
  };

  for (const line of lines) {
    if (fence !== null) {
      if (isFenceClosing(line, fence.char, fence.length)) {
        fence = null;
        continue;
      }
      if (SHELL_FENCE_LANGUAGES.has(fence.language)) {
        const cleaned = stripTrailingShellComment(line);
        if (cleaned.length > 0 && isRelevantSnippet(cleaned)) {
          extracted.push({ file, heading, kind: "fenced", raw: cleaned });
        }
      }
      continue;
    }

    const opening = parseFenceOpening(line);
    if (opening !== null) {
      flushParagraph();
      fence = opening;
      continue;
    }

    const headingMatch = /^#{1,6}\s+(.+)$/u.exec(line);
    if (headingMatch) {
      flushParagraph();
      heading = headingMatch[1].trim();
      extracted.push(...extractParagraphInlineSpans(file, heading, [heading]));
      continue;
    }

    if (line.trim().length === 0) {
      flushParagraph();
      continue;
    }

    paragraphLines.push(line);
  }

  flushParagraph();
  return extracted;
}

/**
 * Split a literal CLI invocation into shell-like tokens, returning `null` on an unclosed quote.
 */
function tokenizeLiteralCommand(raw: string): string[] | null {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let hasToken = false;

  for (const char of raw) {
    if (quote !== null) {
      if (char === quote) {
        quote = null;
      } else {
        current += char;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      hasToken = true;
      continue;
    }
    if (/\s/u.test(char)) {
      if (hasToken) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }
    current += char;
    hasToken = true;
  }

  if (quote !== null) return null;
  if (hasToken) tokens.push(current);
  return tokens;
}

/**
 * Build a stable lookup key for a pinned ambiguous prose fragment.
 */
function buildPinKey(
  invocation: Pick<ExtractedInvocation, "file" | "heading" | "raw">,
): string {
  return `${invocation.file}\0${invocation.heading}\0${invocation.raw}`;
}

/**
 * Decide whether an extracted invocation belongs to a deferred non-literal category.
 */
function classifyDeferredReason(
  invocation: ExtractedInvocation,
  pinnedLookup: ReadonlyMap<string, PinnedAmbiguousFragment>,
  matchedPinKeys: Set<string>,
): { reason: DeferralReason; note?: string } | null {
  if (WRAPPER_COMMAND_PATTERN.test(invocation.raw)) {
    return { reason: "wrapper" };
  }
  const withoutPlaceholders = invocation.raw.replaceAll(
    PLACEHOLDER_TOKEN_PATTERN,
    "PLACEHOLDER",
  );
  if (SHELL_EXPRESSION_PATTERN.test(withoutPlaceholders)) {
    return { reason: "shell-expression" };
  }
  if (PLACEHOLDER_PATTERN.test(invocation.raw)) {
    return { reason: "placeholder" };
  }
  const pinKey = buildPinKey(invocation);
  const pinned = pinnedLookup.get(pinKey);
  if (pinned) {
    matchedPinKeys.add(pinKey);
    return { reason: "ambiguous-fragment", note: pinned.note };
  }
  return null;
}

/**
 * Run the shared extraction, classification, and `parseCLIArgs` pipeline over Markdown documents.
 *
 * Exclusions are separated before candidate counting so bare executable mentions and quoted version
 * lines never distort parser coverage, and deferrals are classified before calling `parseCLIArgs` so
 * templates, wrappers, and shell expressions stay visible for manual review instead of failing or
 * accidentally passing as literal paths.
 */
function checkMarkdownDocuments(
  documents: readonly MarkdownDocument[],
  pinnedFragments: readonly PinnedAmbiguousFragment[] = PINNED_AMBIGUOUS_FRAGMENTS,
): ShippedCommandReport {
  const pinnedLookup = new Map(
    pinnedFragments.map((pin) => [buildPinKey(pin), pin]),
  );
  const matchedPinKeys = new Set<string>();
  const candidates: ExtractedInvocation[] = [];
  const accepted: AcceptedInvocation[] = [];
  const rejected: RejectedInvocation[] = [];
  const deferred: DeferredInvocation[] = [];
  const excluded: ExcludedMention[] = [];

  for (const doc of documents) {
    const invocations = extractMarkdownInvocations(doc.file, doc.content);
    for (const invocation of invocations) {
      if (invocation.raw === "goat-flow") {
        excluded.push({ ...invocation, reason: "prose-bare-executable" });
        continue;
      }
      if (QUOTED_OUTPUT_PATTERN.test(invocation.raw)) {
        excluded.push({ ...invocation, reason: "quoted-output" });
        continue;
      }

      candidates.push(invocation);
      const deferral = classifyDeferredReason(
        invocation,
        pinnedLookup,
        matchedPinKeys,
      );
      if (deferral !== null) {
        deferred.push({ ...invocation, ...deferral });
        continue;
      }

      const tokens = tokenizeLiteralCommand(invocation.raw);
      if (tokens === null || tokens[0] !== "goat-flow") {
        deferred.push({ ...invocation, reason: "shell-expression" });
        continue;
      }

      try {
        const parsed = parseCLIArgs(tokens.slice(1));
        accepted.push({ ...invocation, command: parsed.command, parsed });
      } catch (error) {
        rejected.push({
          ...invocation,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  const unmatchedPins = pinnedFragments.filter(
    (pin) => !matchedPinKeys.has(buildPinKey(pin)),
  );

  return {
    filesScanned: documents.length,
    candidates,
    accepted,
    rejected,
    deferred,
    excluded,
    unmatchedPins,
  };
}

/**
 * Load every shipped Markdown document from `workflow/skills/` and `workflow/setup/`.
 */
function loadShippedGuidanceDocuments(): MarkdownDocument[] {
  const relativeFiles = SHIPPED_GUIDANCE_ROOTS.flatMap((root) =>
    walkMarkdownFiles(join(PROJECT_ROOT, root)),
  );
  return relativeFiles.map((file) => ({
    file,
    content: readFileSync(join(PROJECT_ROOT, file), "utf8"),
  }));
}

/**
 * Format parser rejections with file, heading, raw command, and parser error message.
 */
function formatRejections(rejected: readonly RejectedInvocation[]): string {
  return rejected
    .map(
      (entry) =>
        `${entry.file} :: ${entry.heading} [${entry.kind}] \`${entry.raw}\` => ${entry.error}`,
    )
    .join("\n");
}

describe("shipped guidance command parser contract", () => {
  it("parses all literal commands across workflow/skills and workflow/setup with full reconciliation and repeatable output", (context) => {
    const documents = loadShippedGuidanceDocuments();
    const first = checkMarkdownDocuments(documents);
    const second = checkMarkdownDocuments(documents);

    assert.ok(
      first.filesScanned > 0,
      "Expected shipped guidance Markdown files under workflow/skills and workflow/setup",
    );
    assert.ok(
      first.accepted.length > 0,
      "Expected at least one literal goat-flow invocation to be accepted",
    );
    assert.ok(
      first.deferred.length > 0,
      "Expected templated or wrapped invocations to remain explicitly deferred",
    );
    assert.equal(
      first.candidates.length,
      first.accepted.length + first.rejected.length + first.deferred.length,
      "Candidate count must reconcile exactly with accepted + rejected + deferred",
    );
    assert.deepEqual(
      first.unmatchedPins,
      [],
      "Pinned ambiguous-fragment deferrals must stay grounded in live guidance",
    );
    assert.equal(
      first.rejected.length,
      0,
      `Found invalid shipped goat-flow commands:\n${formatRejections(first.rejected)}`,
    );

    assert.deepEqual(
      first.accepted.map(({ file, heading, kind, raw, command }) => ({
        file,
        heading,
        kind,
        raw,
        command,
      })),
      second.accepted.map(({ file, heading, kind, raw, command }) => ({
        file,
        heading,
        kind,
        raw,
        command,
      })),
    );
    assert.deepEqual(first.deferred, second.deferred);
    assert.deepEqual(first.excluded, second.excluded);
    context.diagnostic(
      `shipped-command-parser summary: files=${first.filesScanned} candidates=${first.candidates.length} accepted=${first.accepted.length} rejected=${first.rejected.length} deferred=${first.deferred.length} excluded=${first.excluded.length}`,
    );
    for (const entry of first.deferred) {
      context.diagnostic(
        `deferred [${entry.reason}] ${entry.file} :: ${entry.heading} -> ${entry.raw}`,
      );
    }
  });

  it("extracts and accepts quality history and quality diff controls plus latest-pair flags", () => {
    const report = checkMarkdownDocuments(loadShippedGuidanceDocuments());
    const qualityGuideAccepted = report.accepted.filter(
      (entry) =>
        entry.file === "workflow/setup/reference/quality-readme.md" &&
        entry.heading === "Quality Report History",
    );

    assert.ok(
      qualityGuideAccepted.some(
        (entry) => entry.raw === "goat-flow quality history",
      ),
      "Expected workflow/setup/reference/quality-readme.md to contribute `goat-flow quality history`",
    );
    assert.ok(
      qualityGuideAccepted.some(
        (entry) => entry.raw === "goat-flow quality diff",
      ),
      "Expected workflow/setup/reference/quality-readme.md to contribute `goat-flow quality diff`",
    );

    const templatedPlansCheck = report.deferred.filter(
      (entry) =>
        entry.file === "workflow/skills/goat-plan/SKILL.md" &&
        entry.raw ===
          "goat-flow plans check .goat-flow/plans/<active> --strict",
    );
    assert.equal(
      templatedPlansCheck.length,
      1,
      "Expected templated plans check in goat-plan/SKILL.md to stay visible as deferred",
    );
    assert.equal(templatedPlansCheck[0]?.reason, "placeholder");

    const latestPairReport = checkMarkdownDocuments(
      [
        {
          file: "synthetic/quality-positive-control.md",
          content: [
            "# Latest Pair Control",
            "",
            "Run `goat-flow quality diff --agent codex --mode harness` to compare the latest saved pair.",
          ].join("\n"),
        },
      ],
      [],
    );

    assert.equal(latestPairReport.rejected.length, 0);
    assert.equal(latestPairReport.deferred.length, 0);
    assert.equal(latestPairReport.accepted.length, 1);
    const parsed = latestPairReport.accepted[0]?.parsed;
    assert.equal(parsed?.command, "quality");
    assert.equal(parsed?.qualitySubcommand, "diff");
    assert.equal(parsed?.agent, "codex");
    assert.equal(parsed?.qualityMode, "harness");
  });

  it("rejects quality diff with two quality-history fixture paths through the same extractor and parser check", () => {
    const firstFixture =
      "test/fixtures/quality-history/2026-04-01-0900-claude-aaaaa.json";
    const secondFixture =
      "test/fixtures/quality-history/2026-04-15-1000-claude-bbbbb.json";
    assert.ok(
      existsSync(join(PROJECT_ROOT, firstFixture)),
      `Missing expected quality-history fixture: ${firstFixture}`,
    );
    assert.ok(
      existsSync(join(PROJECT_ROOT, secondFixture)),
      `Missing expected quality-history fixture: ${secondFixture}`,
    );

    const misuseReport = checkMarkdownDocuments(
      [
        {
          file: "synthetic/quality-misuse-control.md",
          content: [
            "# Negative Control",
            "",
            "## Two-Path Quality Diff",
            "",
            `Compare two reports with \`goat-flow quality diff ${firstFixture} ${secondFixture}\`.`,
          ].join("\n"),
        },
      ],
      [],
    );

    assert.equal(misuseReport.candidates.length, 1);
    assert.equal(misuseReport.accepted.length, 0);
    assert.equal(misuseReport.deferred.length, 0);
    assert.equal(misuseReport.rejected.length, 1);
    assert.equal(
      misuseReport.rejected[0]?.file,
      "synthetic/quality-misuse-control.md",
    );
    assert.equal(misuseReport.rejected[0]?.heading, "Two-Path Quality Diff");
    assert.match(
      misuseReport.rejected[0]?.error ?? "",
      /quality diff accepts at most one positional pair/u,
    );
  });

  it("handles wrapped spans, repeats, commented shell lines, deferrals, exclusions, and unpinned errors", () => {
    const synthetic = [
      "# Synthetic Controls",
      "",
      "## Extractor And Classifier",
      "",
      "Wrapped span: `goat-flow",
      "quality history` and repeats `goat-flow index` then `goat-flow index`.",
      "",
      "Prose mention `goat-flow` and output `goat-flow v1.21.0` stay excluded.",
      "",
      "Placeholders `goat-flow audit . --agent {agent}`,",
      "wrappers `npx @blundergoat/goat-flow@1.21.0 audit .` and `node --import tsx src/cli/cli.ts manifest --check`,",
      "shell expressions `goat-flow redact < draft.md` and `goat-flow index && goat-flow stats --check`.",
      "",
      "Invalid flag `goat-flow quality diff --not-a-flag` and unpinned `goat-flow plans check --strict` fail.",
      "",
      "```bash",
      "# Leading comment line ignored",
      "goat-flow stats --check # trailing comment stripped",
      "```",
      "",
      "```markdown",
      "Non-shell fence example: `goat-flow quality diff --ignored-in-markdown-fence`",
      "```",
    ].join("\n");

    const report = checkMarkdownDocuments(
      [{ file: "synthetic/controls.md", content: synthetic }],
      PINNED_AMBIGUOUS_FRAGMENTS,
    );

    assert.equal(
      report.candidates.length,
      report.accepted.length + report.rejected.length + report.deferred.length,
    );
    assert.deepEqual(
      report.accepted.map((entry) => ({ kind: entry.kind, raw: entry.raw })),
      [
        { kind: "inline", raw: "goat-flow quality history" },
        { kind: "inline", raw: "goat-flow index" },
        { kind: "inline", raw: "goat-flow index" },
        { kind: "fenced", raw: "goat-flow stats --check" },
      ],
    );
    assert.deepEqual(
      report.excluded.map((entry) => ({
        reason: entry.reason,
        raw: entry.raw,
      })),
      [
        { reason: "prose-bare-executable", raw: "goat-flow" },
        { reason: "quoted-output", raw: "goat-flow v1.21.0" },
      ],
    );
    assert.deepEqual(
      report.deferred.map((entry) => ({
        reason: entry.reason,
        raw: entry.raw,
      })),
      [
        { reason: "placeholder", raw: "goat-flow audit . --agent {agent}" },
        { reason: "wrapper", raw: "npx @blundergoat/goat-flow@1.21.0 audit ." },
        {
          reason: "wrapper",
          raw: "node --import tsx src/cli/cli.ts manifest --check",
        },
        { reason: "shell-expression", raw: "goat-flow redact < draft.md" },
        {
          reason: "shell-expression",
          raw: "goat-flow index && goat-flow stats --check",
        },
      ],
    );
    assert.equal(report.rejected.length, 2);
    assert.equal(
      report.rejected[0]?.raw,
      "goat-flow quality diff --not-a-flag",
    );
    assert.equal(report.rejected[1]?.raw, "goat-flow plans check --strict");
    assert.match(
      report.rejected[1]?.error ?? "",
      /plans check requires one <plan-path>/u,
    );
  });
});
