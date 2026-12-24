/** Score evidence in the selected project's two root instructions without executing project code. */
import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { load } from "js-yaml";
import { isRecord } from "../config/config-vocabulary.js";
import { loadConfig } from "../config/reader.js";
import { createFS } from "../facts/fs.js";
import { readProjectTextFile } from "../project-file.js";

const instructions = ["AGENTS.md", "CLAUDE.md"] as const;
type FileName = (typeof instructions)[number];
type Input =
  | { state: "missing" | "unavailable" }
  | { state: "blank" | "readable"; text: string };

const rubric = [
  { id: "accuracy", name: "Accuracy", weight: 25 },
  { id: "permissions", name: "Permissions", weight: 20 },
  { id: "actionability", name: "Actionability", weight: 15 },
  { id: "verification", name: "Verification", weight: 15 },
  { id: "context", name: "Context efficiency", weight: 15 },
  { id: "discoverability", name: "Discoverability", weight: 10 },
] as const;

type Category = (typeof rubric)[number]["id"];
type Outcome = "pass" | "fail" | "unverified" | "inapplicable";
/** Evidence is display text. Never include raw matches or file diagnostics. */
interface Check {
  id: string;
  name: string;
  category: Category;
  outcome: Outcome;
  evidence: string;
}

// A dangling link or rejected read tells us nothing about the contents.
function absent(error: unknown): boolean {
  return isRecord(error) && error.code === "ENOENT";
}

/** Keep blank files measurable and distinguish a missing path from a rejected read. */
function readInput(root: string, path: string, maxBytes: number): Input {
  try {
    const text = readProjectTextFile(root, path, maxBytes);
    return { state: text.trim() ? "readable" : "blank", text };
  } catch (error) {
    return { state: absent(error) ? "missing" : "unavailable" };
  }
}

/** Take one bounded snapshot of each root instruction file for scoring and review. */
function readInstructions(root: string) {
  return instructions.map((file) => ({
    file,
    input: readInput(root, file, 256 * 1024),
  }));
}

/** Preserve the audit line count even for an empty file. Unreadable inputs have no measurements. */
function metrics(input: Input) {
  if (!("text" in input)) return { lines: null, estimatedTokens: null };
  const { text } = input;
  return {
    lines: text.split("\n").length - Number(text.endsWith("\n")),
    estimatedTokens: Math.ceil(Buffer.byteLength(text, "utf8") / 4),
  };
}

// Inject the bounded snapshot so loadConfig cannot follow a link or reread changed YAML.
function lineLimits(root: string) {
  const input = readInput(root, ".goat-flow/config.yaml", 64 * 1024);
  if (input.state === "unavailable") return null;
  const text = "text" in input ? input.text : null;
  const loaded = loadConfig(root, { ...createFS(root), readFile: () => text });
  if (!loaded.valid) return null;
  const { target, limit } = loaded.config.lineLimits;
  if (
    !Number.isSafeInteger(target) ||
    !Number.isSafeInteger(limit) ||
    target >= limit
  )
    return null;
  // Normalisation loses whether a value equal to the default was explicitly configured.
  const raw: unknown = load(text ?? "");
  const settings = isRecord(raw) ? raw["line-limits"] : undefined;
  return { target, limit, settings: isRecord(settings) ? settings : {} };
}

type Limits = ReturnType<typeof lineLimits>;

/** Check the target and hard limit separately. Invalid settings leave both unverified. */
function budgetChecks(lines: number, limits: Limits): Check[] {
  return (["target", "limit"] as const).map((key) => {
    const name = key === "target" ? "Line target" : "Hard line limit";
    const base = { id: `context.${key}`, category: "context" as const, name };
    if (!limits)
      return {
        ...base,
        outcome: "unverified",
        evidence: "Project line limits are invalid or unavailable.",
      };
    const origin = Object.hasOwn(limits.settings, key)
      ? "configured"
      : "default";
    return {
      ...base,
      outcome: lines <= limits[key] ? "pass" : "fail",
      evidence: `${lines} lines against the ${origin} ${key} of ${limits[key]}.`,
    };
  });
}

// A shell comment cannot change the surrounding Markdown section. Blank lines
// preserve the example label until its indented content ends.
function skipInstructionLine(raw: string, fenced: boolean, example: boolean) {
  return (
    /^\s*(?:>|$)/.test(raw) ||
    (fenced && /^\s*#/.test(raw)) ||
    (example && /^(?: {4}|\t)/.test(raw))
  );
}

/** Keep shell instructions but exclude fenced examples and non-command snippets. */
function* instructionLines(text: string) {
  let fence = "";
  let skipBlock = false;
  let example = false;
  for (const raw of text.replace(/<!--[\s\S]*?(?:-->|$)/g, "").split("\n")) {
    const line = raw.trim();
    const marker = /^(`{3,}|~{3,})/.exec(line)?.[0];
    if (marker) {
      if (!fence) {
        fence = marker;
        skipBlock =
          example ||
          !/^(?:`{3,}|~{3,})(?:bash|sh|shell|console|txt|text)?$/i.test(line);
      } else if (line.startsWith(fence)) {
        fence = "";
        skipBlock = false;
      }
      example = false;
      continue;
    }
    if (skipBlock || skipInstructionLine(raw, !!fence, example)) continue;
    example =
      /^(?:[-*]\s*)?\**(?:for example\b|examples?\b|samples?\b|e\.g\.|placeholder\b)/i.test(
        line,
      );
    if (!example) yield line;
  }
}

/** Skip example sections, including nested headings, until a peer or parent heading resumes the rules. */
function ruleLines(text: string) {
  let exampleDepth = 0;
  const rules: string[] = [];
  for (const line of instructionLines(text)) {
    const heading = /^(#+)\s+/.exec(line)?.[1];
    if (heading && heading.length <= exampleDepth) exampleDepth = 0;
    if (
      !exampleDepth &&
      /^#+\s+(?:illustrative )?(?:examples?|samples?|placeholders?)\b/i.test(
        line,
      )
    )
      exampleDepth = heading?.length ?? 1;
    if (!exampleDepth) rules.push(line);
  }
  return rules;
}

/** Keep item identifiers stable across edits without returning their project-controlled names. */
function itemId(kind: string, claim: string) {
  return `${kind}.${createHash("sha256").update(claim).digest("hex").slice(0, 16)}`;
}

/** An absent scripts key means no commands are defined. Return null when the manifest cannot prove that. */
function scriptMap(root: string) {
  const input = readInput(root, "package.json", 1024 * 1024);
  if (input.state !== "readable") return null;
  try {
    const pkg: unknown = JSON.parse(input.text);
    if (!isRecord(pkg)) return null;
    if (!Object.hasOwn(pkg, "scripts")) return {};
    return isRecord(pkg.scripts) ? pkg.scripts : null;
  } catch {
    // Malformed package data cannot disprove the command.
    return null;
  }
}

/** Only a string script confirms a command. A known scripts map can disprove a missing key. */
function scriptOutcome(
  scripts: ReturnType<typeof scriptMap>,
  key: string,
): Outcome {
  if (!scripts) return "unverified";
  if (!Object.hasOwn(scripts, key)) return "fail";
  return typeof scripts[key] === "string" ? "pass" : "unverified";
}

/** Check each path component so a linked directory cannot lead the lookup outside the project. */
function guideOutcome(root: string, path: string): Outcome {
  let current = root;
  const parts = path.split("/");
  // Only inspect regular local Markdown paths. Stop before descending through any linked directory.
  if (
    parts.length > 16 ||
    parts.some((part) => !part || part === ".." || part === ".")
  )
    return "unverified";
  try {
    for (const part of parts) {
      current = join(current, part);
      const stat = lstatSync(current);
      if (stat.isSymbolicLink()) return "unverified";
      if (current === join(root, path))
        return stat.isFile() ? "pass" : "unverified";
      if (!stat.isDirectory()) return "unverified";
    }
  } catch (error) {
    if (absent(error)) return "fail";
  }
  return "unverified";
}

const references = {
  accuracy: {
    name: "npm run",
    pattern:
      /\bnpm[ \t]+run[ \t]+([a-zA-Z0-9_][\w:.-]{0,99}?)(?=[.,;:!?]?(?:\s|[`'")]|$))/g,
    pass: "The root package.json defines this script.",
    fail: "The root package.json scripts map has no entry for this command.",
    unverified: "The script name or root scripts map could not be verified.",
  },
  discoverability: {
    name: "Markdown guide link",
    pattern:
      /(?<!!)\[[^\]\n]{1,250}\]\((?:\.\/)?([\w./-]{1,240}\.md)(?:#[\w.-]+)?\)/gi,
    pass: "The link resolves to a local guide.",
    fail: "The linked guide is missing from the project.",
    unverified:
      "The destination could not be confirmed as a regular file inside the project.",
  },
};

/** Only npm options before the script argument separator can change the package. */
function selectsOtherPackage(text: string, start: number) {
  const [options = ""] = text
    .slice(start, start + 512)
    .split(/[\r\n`;&|]|[.,:!?](?=\s)|[ \t]+--(?:[ \t]|$)|\bnpm[ \t]+run\b/, 1);
  return /[ \t](?:--(?:workspaces?|prefix)|-w)(?=[= \t.,]|$)/.test(options);
}

/** Check distinct literals in document order and make any limit visible in the coverage. */
function referenceChecks(
  category: keyof typeof references,
  text: string,
  verify: (value: string) => Outcome,
): Check[] {
  const spec = references[category];
  const checks: Check[] = [];
  const seen = new Set<string>();
  let occurrence = 0;
  for (const match of text.matchAll(spec.pattern)) {
    occurrence++;
    const key = match[1];
    if (!key || seen.has(key)) continue;
    if (
      category === "accuracy" &&
      selectsOtherPackage(text, match.index + match[0].length)
    )
      continue;
    if (seen.size >= 64) {
      checks.push({
        id: category + ".truncated",
        category,
        name: spec.name,
        outcome: "unverified",
        evidence: "Only the first 64 distinct references were checked.",
      });
      break;
    }
    seen.add(key);
    const outcome = verify(key);
    if (outcome === "inapplicable") continue;
    checks.push({
      id: itemId(category, key),
      category,
      name: `${spec.name} reference ${occurrence}`,
      outcome,
      evidence: spec[outcome],
    });
  }
  if (!checks.length)
    checks.push({
      id: category + ".none",
      category,
      name: spec.name,
      outcome: "inapplicable",
      evidence: "No supported literal reference outside examples.",
    });
  return checks;
}

const approvalPrefix =
  /^(?:(?:you |agents? )?must |always )?(?:ask (?:first )?before|(?:approval|permission) (?:is )?required (?:for|before)|get approval (?:before|for)) +(?=\w)/i;

const policyRules = [
  ["permissions", "approval", "Approval triggers", approvalPrefix],
  [
    "permissions",
    "prohibition",
    "Prohibited actions",
    /\b(?:never|must not|do not|cannot)\s+(?:commit|push|edit|modify|run|write|delete|expose|deploy|change|remove|bypass|share|send|use|merge)\b/i,
  ],
  [
    "verification",
    "required",
    "Required check",
    /^(?:(?:you |agents? )?must |always |required to )?run +`?(?:npm (?:test|run [\w:-]+)|(?:the )?(?:tests?|checks?|preflight|lint|typecheck|owning suites)|pytest|make test)\b/i,
  ],
  [
    "verification",
    "failure",
    "Failure response",
    /\b(?:if|when|on)\b[^\n]{0,64}\b(?:fail\w*|break\w*)\b[^\n]{0,64}\b(?:stop|report|fix|retry|investigate|diagnose)\b|\bstop\b[^\n]{0,64}\b(?:fail\w*|break\w*)\b/i,
  ],
  [
    "verification",
    "skip",
    "Skip guidance",
    /\b(?:skip(?:ping)? (?:\w+ ){0,3}(?:tests?|checks?) (?:only |when |if |for )|(?:never|do not) skip (?:the )?(?:tests?|checks?)|(?:skip\w*|cannot run)\b[^\n]{0,90}\b(?:report|explain|record|run|document)\b)/i,
  ],
] as const;

/** Keep conditions with their response. Only imperatives can start after a label. */
function policyChecks(file: FileName, text: string) {
  const sentences = text
    .replace(/^(?:[-*]|\d+[.)])[ \t]+/gm, "")
    .replace(/\*\*/g, "")
    .split(/\n|[.!?] +/)
    .filter(
      (sentence) =>
        !/(?:^|: | - )optional(?:ly)?\b|\(optional\)|\bif (?:requested|desired)\b/i.test(
          sentence,
        ),
    );
  const clauses = sentences
    .flatMap((sentence) => sentence.split(/(?::| -) +/))
    .map((clause) =>
      clause.replace(
        /^before (.{1,100}), ask and wait for approval\b/i,
        "Ask before $1",
      ),
    );
  const policies = permissions(file, clauses);
  const checks = policyRules.map(([category, key, name, pattern]): Check => {
    const candidates =
      key === "approval" || key === "required" ? clauses : sentences;
    const pass =
      (key === "approval" && policies.some((p) => p.rule === "approval")) ||
      candidates.some((candidate) => {
        if (key === "failure")
          candidate = candidate.replace(
            /\b(?:never|do not|must not|cannot|don't) +(?:stop|report|fix|retry|investigate|diagnose)\b/gi,
            "",
          );
        return pattern.test(candidate);
      });
    return {
      category,
      id: `${category}.${key}`,
      name,
      outcome: pass ? "pass" : "unverified",
      evidence: pass
        ? `Recognised explicit guidance for ${name.toLowerCase()}.`
        : "No explicit rule recognised. Check the project policy before treating this as a gap.",
    };
  });
  return { checks, policies };
}

/** Fail explicit placeholders and leave unfamiliar wording for human review. */
function stepOutcome(step: string) {
  if (/^(?:tbd|todo|\.{3}|pending|none|-)?[.!]?$/i.test(step)) return "fail";
  if (
    /^(?:must |always )?(?:read|check|review|assess|test|plan|run|ask|verify|confirm|build|install|write|implement|add|remove|update|record|report|edit|open|stop|inspect|validate|compare|scope|act|document|fix|use|collect|follow|select|choose|ensure|reconcile|tick|keep|grep)\b/i.test(
      step,
    )
  )
    return "pass";
  return "unverified";
}

/** Restrict numbered lists to workflow sections so unrelated lists cannot affect the score. */
function workflowSteps(lines: string[]) {
  let inWorkflow = false;
  const steps = new Set<string>();
  for (const line of lines) {
    if (/^#{1,2}\s/.test(line))
      inWorkflow =
        /\b(?:workflow|execution loop|steps|procedure|definition of done)\b/i.test(
          line,
        );
    const step =
      /^(?:#{1,4}\s+)?step\s+\d+[:.) -]+\s*(.*)$/i.exec(line)?.[1] ??
      (inWorkflow ? /^(?:\d+[.)]|###)\s+(.+)$/.exec(line)?.[1] : undefined);
    if (step !== undefined) steps.add(step.replace(/[*`]/g, "").trim());
  }
  return steps;
}

/** Assess up to 64 distinct steps and report when the list exceeds that limit. */
function workflowChecks(lines: string[]): Check[] {
  const steps = workflowSteps(lines);
  if (!steps.size)
    return [
      {
        category: "actionability",
        id: "workflow.none",
        name: "Workflow steps",
        outcome: "inapplicable",
        evidence: "No numbered workflow or named steps recognised.",
      },
    ];
  const checks: Check[] = [];
  for (const step of steps) {
    if (checks.length === 64) {
      checks.push({
        id: "workflow.truncated",
        category: "actionability",
        name: "Further steps",
        outcome: "unverified",
        evidence: "Only the first 64 distinct steps were checked.",
      });
      break;
    }
    const outcome = stepOutcome(step);
    const evidence = {
      pass: "The step names an action.",
      fail: "The step is an empty placeholder.",
      unverified: "An action could not be confirmed in this step.",
    };
    checks.push({
      id: itemId("workflow", step),
      category: "actionability",
      name: `Workflow step ${checks.length + 1}`,
      outcome,
      evidence: evidence[outcome],
    });
  }
  return checks;
}

/** Internal comparison key. Only the generated anchor may appear in the response. */
interface Permission {
  file: FileName;
  scope: string;
  rule: "approval" | "allowed" | "forbidden";
  anchor: string;
}

/** Interpret “never ... without approval” as an approval trigger before extracting the target. */
function permissionAction(line: string) {
  const withoutApproval = /\swithout (?:prior )?(?:approval|permission)$/i;
  const prohibited =
    /^(?:never|do not|(?:you |agents? )?(?:must not|cannot))\s+/i;
  const allowed = /^(?:(?:you |agents? )?(?:may|can)|always)\s+/i;
  if (approvalPrefix.test(line))
    return {
      rule: "approval",
      action: line.replace(approvalPrefix, ""),
    } as const;
  const action = line.replace(withoutApproval, "").trimEnd();
  if (prohibited.test(action))
    return {
      rule: action === line ? "forbidden" : "approval",
      action: action.replace(prohibited, ""),
    } as const;
  if (allowed.test(action))
    return { rule: "allowed", action: action.replace(allowed, "") } as const;
}

// Match only explicit counterparts. Keep differently scoped policies out of automatic decisions.
function permissions(file: FileName, clauses: string[]): Permission[] {
  const found: Permission[] = [];
  for (const clause of clauses) {
    const policy = permissionAction(
      clause.replace(/[*`]/g, "").replace(/[.!]$/, "").trim(),
    );
    if (!policy) continue;
    const match =
      /^(edit(?:ing)?|modif(?:y|ying)|commit(?:ting)?|push(?:ing)?|deploy(?:ing)?|delet(?:e|ing))(?:\s+(.+))?$/i.exec(
        policy.action,
      );
    if (!match) continue;
    const [, verb = "", target = ""] = match;
    const path = target
      .replace(/^(?:(?:anything|files?|route handlers?) )?(?:under|in) /i, "")
      .replace(/\/$/, "");
    if (!/^[\w./-]*$/.test(path)) continue;
    const action = verb
      .toLowerCase()
      .replace(/ing$/, "")
      .replace(/^committ$/, "commit")
      .replace(/^delet$/, "delete");
    found.push({
      file,
      rule: policy.rule,
      scope: `${action}:${path}`,
      anchor: `${file} · ${verb.toLowerCase()} rule ${found.length + 1}`,
    });
  }
  return found;
}

/** Keep all evidence visible while counting only passes and failures toward the percentage. */
function categoryScore(category: (typeof rubric)[number], checks: Check[]) {
  const selected = checks.filter((c) => c.category === category.id);
  const passed = selected.filter((c) => c.outcome === "pass").length;
  const assessed = passed + selected.filter((c) => c.outcome === "fail").length;
  return {
    ...category,
    checks: selected,
    passed,
    assessed,
    percent: assessed ? (100 * passed) / assessed : null,
  };
}

/** Round once after averaging assessed scores. An empty group has no score. */
function mean(values: (number | null)[]) {
  const known = values.filter((value) => value !== null);
  return known.length
    ? Math.round(known.reduce((sum, value) => sum + value, 0) / known.length)
    : null;
}

/** A fixed root file can contribute metrics even when no checks are assessable. */
interface FileEvidence {
  file: FileName;
  state: Input["state"];
  lines: number | null;
  estimatedTokens: number | null;
  checks: Check[];
}

/** Weight only assessed categories. Keep the fractions until each displayed value is calculated.
 *
 * @param evidence - one entry per root file, including unavailable peers with no checks
 * @returns file scores and category means with the names of the contributing files
 */
export function scoreInstructions(evidence: FileEvidence[]) {
  const scored = evidence.map(({ checks, ...file }) => {
    const categories = rubric.map((category) =>
      categoryScore(category, checks),
    );
    const weight = categories.reduce(
      (n, c) => n + (c.assessed ? c.weight : 0),
      0,
    );
    const weighted = categories.reduce(
      (n, c) => n + c.weight * (c.percent ?? 0),
      0,
    );
    return {
      ...file,
      categories,
      score: weight ? Math.round(weighted / weight) : null,
      assessed: categories.reduce((n, c) => n + c.assessed, 0),
      incomplete:
        weight < 100 || checks.some((c) => c.outcome === "unverified"),
    };
  });
  const categories = rubric.map((category, index) => {
    const percentages = scored.map(
      (file) => file.categories[index]?.percent ?? null,
    );
    return {
      ...category,
      score: mean(percentages),
      contributors: scored
        .filter((_, i) => percentages[i] !== null)
        .map((f) => f.file),
    };
  });
  const files = scored.map((file) => ({
    ...file,
    categories: file.categories.map(({ percent, ...category }) => ({
      ...category,
      score: percent === null ? null : Math.round(percent),
    })),
  }));
  return {
    score: mean(files.map((file) => file.score)),
    contributors: files
      .filter((file) => file.score !== null)
      .map((file) => file.file),
    incomplete: files.some((file) => file.incomplete),
    categories,
    files,
  };
}

/** Evaluate only the selected project. No instruction text, referenced path or parser diagnostic leaves this boundary.
 *
 * @param root - validated project directory for this request
 * @returns a fresh score report and ordered review findings, independent of runner settings
 */
export function evaluateInstructions(root: string) {
  const limits = lineLimits(root);
  const scripts = scriptMap(root);
  const policies: Permission[] = [];
  const evidence = readInstructions(root).map(({ file, input }) => {
    const counts = metrics(input);
    const base = { file, state: input.state, ...counts };
    if (input.state !== "readable" || counts.lines === null)
      return { ...base, checks: [] };
    const lines = ruleLines(input.text);
    const text = lines.join("\n");
    const policy = policyChecks(file, text);
    policies.push(...policy.policies);
    return {
      ...base,
      checks: [
        ...referenceChecks("accuracy", text, (key) =>
          scriptOutcome(scripts, key),
        ),
        ...policy.checks,
        ...workflowChecks(lines),
        ...budgetChecks(counts.lines, limits),
        ...referenceChecks("discoverability", text, (path) =>
          guideOutcome(root, path),
        ),
      ],
    };
  });
  return {
    ...scoreInstructions(evidence),
    findings: reviewFindings(evidence, policies),
  };
}

/** Each finding must identify the affected file, explain the impact and give a verifiable remedy. */
interface Finding {
  id: string;
  kind: "decision" | "stale" | "coverage" | "cleanup";
  file: FileName;
  title: string;
  anchor: string;
  evidence: string;
  impact: string;
  recommendation: string;
  verification: string;
}

/** Use the first conflict per action and path so repeated rules share one stable decision ID. */
function decisions(policies: Permission[]): Finding[] {
  const first = new Map<string, Permission>();
  const conflicts = new Map<string, Finding>();
  for (const policy of policies) {
    const other = first.get(policy.scope);
    if (!other) {
      first.set(policy.scope, policy);
      continue;
    }
    if (other.rule === policy.rule || conflicts.has(policy.scope)) continue;
    const labels = {
      approval: "requires approval",
      allowed: "allows the action",
      forbidden: "forbids the action",
    };
    conflicts.set(policy.scope, {
      id: itemId("permission", policy.scope),
      kind: "decision",
      file: other.file,
      title: "Decide which permission applies",
      anchor: `${other.anchor} and ${policy.anchor}`,
      evidence: `${other.file} ${labels[other.rule]}. ${policy.file} ${labels[policy.rule]} for the same scope.`,
      impact:
        "Agents could make different decisions about the same change. This carries no automatic penalty.",
      recommendation:
        "Pause the action and ask the owner which rule takes precedence or whether the difference is intentional.",
      verification:
        "Walk through the same change under both rules and confirm when approval is needed.",
    });
  }
  return [...conflicts.values()];
}

const remedies = {
  accuracy: [
    "Missing npm script",
    "The documented command may stop the workflow.",
    "Check the script name against the root package.json and correct the command or restore the intended script.",
    "Compare the scripts map with the instruction and refresh the report.",
  ],
  discoverability: [
    "Missing local guide",
    "An agent may miss required guidance.",
    "Point the link to the current project guide.",
    "Resolve the link from the root instruction file.",
  ],
  actionability: [
    "Incomplete workflow step",
    "The next action is unclear.",
    "Replace the placeholder with an action and its completion condition.",
    "Walk through the step on a representative change.",
  ],
  context: [
    "Line budget exceeded",
    "Frequent instructions may be harder to find.",
    "Move occasional guidance into a linked guide and retain approval rules.",
    "Recount lines against the target and hard limit.",
  ],
} as const;

/** Keep the coverage ID stable when a file changes between blank and unavailable. */
function coverageFinding(
  file: FileName,
  state: "blank" | "unavailable",
): Finding {
  return {
    id: file + ".coverage",
    file,
    kind: "coverage",
    title: `${file} is ${state}`,
    anchor: file,
    evidence:
      state === "blank"
        ? "The file contains no instruction text."
        : "A safe, bounded read could not confirm this file.",
    impact: "The file contributes no score.",
    recommendation:
      state === "blank"
        ? "Confirm whether this file needs project rules."
        : "Check file access, size and whether the file is a regular file.",
    verification: "Refresh and check this file's coverage.",
  };
}

/** Permission decisions must precede stale references, coverage gaps and optional cleanup. */
function reviewFindings(files: FileEvidence[], policies: Permission[]) {
  const stale: Finding[] = [];
  const cleanup: Finding[] = [];
  const coverage: Finding[] = [];
  for (const { file, state, checks } of files) {
    if (state === "blank" || state === "unavailable") {
      coverage.push(coverageFinding(file, state));
    }
    for (const check of checks) {
      const category = check.category;
      if (check.outcome !== "fail") continue;
      if (category === "permissions" || category === "verification") continue;
      const [title, impact, recommendation, verification] = remedies[category];
      const isStale = ["accuracy", "discoverability"].includes(category);
      const list = isStale ? stale : cleanup;
      list.push({
        id: file + "." + check.id,
        file,
        kind: isStale ? "stale" : "cleanup",
        title,
        anchor: check.name,
        evidence: check.evidence,
        impact,
        recommendation,
        verification,
      });
    }
  }
  return [...decisions(policies), ...stale, ...coverage, ...cleanup];
}
