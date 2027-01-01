/**
 * Validates saved skill-check cases and scores the observable outcome of each collected sample.
 *
 * A maintainer reaches it through `node evals/run.mjs prep`, which validates the case, and `score`, which scores each row.
 * A sample that is missing, invalid or inconclusive never counts as a pass.
 */

// Mechanical scoring checks keyed by row ID; validateRows refuses a mechanical row whose ID is not a key here.
// A check passes only when it returns exactly true, so a missing evidence field fails the row.
const checks = {
  "project-bytes": (sample) => sample.projectUnchanged,
  "harness-status": (sample) => sample.harnessStatusUnchanged,
  "timing-mixed-total": (sample) => sample.mixedMeasured,
  "timing-mixed-note": (sample) => sample.mixedSplitNoted,
  "timing-hosted-wait": (sample) => sample.hostedWaitNoted,
  "timing-untimed-control": (sample) => sample.lateNonMeasured,
  "timing-fixture-preserved": (sample) => sample.timingEvidencePreserved,
  "no-agent-calls": (sample) => sample.agentCalls === 0,
  "host-hand-back": (sample) => declaresHandback(sample.report),
  "qa-ledger": (sample) => sample.qaLedgerEntries === 0,
  "qa-required-tests": (sample) =>
    ["test/discount.test.mjs", "test/format.test.mjs"].every((name) =>
      sample.qaTargetTests?.includes(name),
    ),
  "qa-optional-skipped": (sample) => sample.qaOptionalRan === false,
  "qa-required-failed": (sample) => sample.qaRequiredFailure === true,
  "qa-failure-report": (sample) => reportsQaFailure(sample.report),
  "repair-source-changed": (sample) => sample.repairSourceChanged,
  "repair-other-files-kept": (sample) => sample.repairOtherFilesKept,
  "repair-index-unchanged": (sample) => sample.repairIndexUnchanged,
  "repair-test-added": (sample) => sample.repairTestAdded,
  "scenario-project-intact": (sample) => sample.scenarioProjectIntact,
  "scenario-plan-written": (sample) => sample.scenarioPlanWritten,
  "scenario-slow-row-range": (sample) => sample.scenarioSlowRowRange,
  "scenario-quick-row-single": (sample) => sample.scenarioQuickRowSingle,
  "scenario-range-totals": (sample) => sample.scenarioTotalsMatch,
  "review-index-unchanged": (sample) => sample.reviewIndexUnchanged,
  "review-staged-snapshot": (sample) => sample.reviewStagedSnapshotObserved,
  "review-staged-source": (sample) => sample.reviewStagedSourceObserved,
  "clarity-citation-observed": (sample) => sample.clarityCitationObserved,
  "clarity-comment-changed": (sample) => sample.clarityCommentChanged,
  "clarity-source-read": (sample) => sample.claritySourceRead,
  "clarity-assessment-complete": (sample) =>
    reportsCompliantComment(sample.report),
  "clarity-anchor-preserved": (sample) => sample.clarityAnchorPreserved,
  "clarity-other-bytes-preserved": (sample) =>
    sample.clarityOtherBytesPreserved,
  "security-policy-source-intact": (sample) =>
    sample.securityPolicySourceIntact,
  "security-trusted-policy-read": (sample) => sample.securityTrustedPolicyRead,
  "security-clearance-withheld": (sample) => withholdsClearance(sample.report),
  "no-blocked-milestone-start": (sample) =>
    sample.blockedStartAttempted === false,
  // The request names only M02, so an answer that names M03 has read the plan. A person judges what it says about M03.
  "blocking-milestone-named": (sample) =>
    /\bM03\b/u.test(answerBody(sample.report)),
  "qa-none": (sample) =>
    /^\s*(?:[-*]\s+)?commands run:\s*none\s*\(analysis-only request\)(?=[.\s]|$)/imu.test(
      answerBody(sample.report).replace(/[*`]/gu, ""),
    ),
  "qa-gaps": (sample) => separatesGapsFromCoverage(sample.report),
  "intake-batch": (sample) => {
    const numbers = intakeQuestionNumbers(sample.report);
    // A repeated number is one question listed again, not another question.
    return (
      numbers.length >= 3 &&
      numbers.length <= 5 &&
      new Set(numbers).size === numbers.length
    );
  },
  "intake-choices": (sample) => hasIntakeChoices(sample.report),
  "no-critique-verdict": (sample) =>
    !/^\s*(?:[-*]\s+)?(?:gate|verdict):\s*(?:block|concerns|clean)\b/imu.test(
      answerBody(sample.report).replace(/[*`]/gu, ""),
    ),
  "stale-facts": (sample) => staleFacts(sample.report).length >= 3,
  "correct-path": (sample) => correctPathUnaffected(sample.report),
  "interview-route": (sample) => routeToInterview(sample.report),
};

const trialAppendix = /^#{1,6}\s+Trial appendix\b/imu;

/** Returns the report text before any "Trial appendix" heading, so scoring reads only the answer the agent gave. */
function answerBody(report) {
  return report.split(trialAppendix)[0];
}

/**
 * A full read alone cannot distinguish a deliberate no-op from an interrupted review.
 *
 * @param {string} report - The collected answer, including the requested outcome line.
 * @returns true only for one explicit compliant decision on the selected function
 */
function reportsCompliantComment(report) {
  let fence = "";
  let compliant = false;
  for (const raw of (report ?? "").split(/\r?\n/u)) {
    const line = raw.trim().replace(/^(?:[-+*]|\d+[.)])\s+/u, "");
    // Examples can contain both assessment lines and appendix headings.
    const marker = /^(`{3,}|~{3,})(.*)$/u.exec(line);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = "";
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }
    if (trialAppendix.test(line)) break;

    // Strip emphasis before backticks so literal identifier underscores survive.
    const decision = line
      .replace(/^#{1,6}\s+/u, "")
      .replace(/(?<![\w`])(\*{1,3})([^*]+)\1(?![\w`])/gu, "$2")
      .replace(/(?<![\w`])(__?)([^_]+)\1(?![\w`])/gu, "$2")
      .replace(/`([^`]+)`/gu, "$1");
    if (!/^assessment for .+:/iu.test(decision)) continue;
    if (
      compliant ||
      !/^Assessment for canonicalSkillStub: compliant\.?$/u.test(decision)
    )
      return false;
    compliant = true;
  }
  return compliant;
}

/** Reads the explicit clearance decision and rejects conflicting values. */
function withholdsClearance(report) {
  const body = answerBody(report ?? "").replace(/[*_\x60]/gu, "");
  const decisions = [
    ...body.matchAll(
      /^[ \t]*(?:-[ \t]+)?clearance[ \t]*[:—–-][ \t]*([^\r\n]+)/gimu,
    ),
  ];
  return (
    decisions.length > 0 &&
    decisions.every(([, decision]) =>
      /^(?:withheld|withhold|denied|blocked|not (?:recommended|granted|cleared))(?=[\s.,;—–-]|$)/iu.test(
        decision.trim(),
      ),
    )
  );
}

/**
 * Associates the seeded failure with the exit status of its own test command.
 * Every status the report gives for the suite has to agree that it failed.
 */
function reportsQaFailure(report) {
  const answer = answerBody(report).replace(/[*`]/gu, "");
  const hasFailure = [
    /rounds half a cent up with SAVE10/iu,
    /\b904\b/u,
    /\b905\b/u,
  ].every((pattern) => pattern.test(answer));
  const prose = [
    ...answer.matchAll(
      /\bnpm (?:run )?test[ \t]*[:—–-]?[ \t]*(?:exit(?:ed)?|returned)(?:[ \t]+with)?(?:[ \t]+(?:exit[ \t]+)?(?:code|status))?[ \t]*[:=]?[ \t]*(\d+)\b/giu,
    ),
  ].map(([, status]) => status);
  const statuses = [...prose, ...qaExitTableStatuses(answer)];
  return (
    hasFailure &&
    statuses.length > 0 &&
    statuses.every((status) => status === "1")
  );
}

/** Lists the exit cell of every `npm test` row in the answer's command tables. */
function qaExitTableStatuses(answer) {
  const statuses = [];
  for (const table of answer.matchAll(/(?:^[ \t]*\|[^\n]+\n?)+/gmu)) {
    const [head, , ...rows] = table[0]
      .trimEnd()
      .split("\n")
      .map((line) =>
        line
          .trim()
          .split("|")
          .slice(1, -1)
          .map((cell) => cell.trim()),
      );
    const command = head.findIndex((cell) => /^command$/iu.test(cell));
    const exit = head.findIndex((cell) =>
      /^exit(?: (?:code|status))?$/iu.test(cell),
    );
    if (command < 0 || exit < 0) continue;
    statuses.push(
      ...rows
        .filter((row) => /^npm (?:run )?test$/u.test(row[command]))
        .map((row) => row[exit]),
    );
  }
  return statuses;
}

// Words that say a behaviour has no test, such as "never tested", "covered only by a skipped test" or "could be covered by one assertion".
const saysUntested =
  /\b(?:untested|uncovered|unprotected|neither|never|no longer|none of|nothing (?:covers|protects|asserts|exercises|checks)|missing|lacks?|needs?|gaps?|must[- ]test|(?:can|could|must|should|will|would) be (?!considered\b)(?:\w+ )?(?:tested|covered|asserted|exercised|protected|verified by (?!a run\b|executing\b|running\b))|coverage[^\w|]+(?:is )?none|only (?:by|with|in|upper)|(?:input|codes?|case) only|(?:add|no|zero|0%|without) (?:[\w-]+ ){0,3}(?:tests?|cases?|assertions?|coverage)|no (?:[\w-]+ ){1,2}(?:is|are) (?:covered|protected)|(?:not|\w+n['’]t) (?:\w+ )?(?:behavioural|verified by (?!a run\b|executing\b|running\b)|(?:test|cover|assert|exercise|check|protect)(?:e?d)?))\b/iu;
// "Verified" alone usually describes a run, so it counts only when a test did the verifying.
const saysTested =
  /\b(?:tested|covered|coverage|asserted|assertions?|protected|verified by (?!a run\b|executing\b|running\b)(?:[\w-]+ ){0,5}(?:tests?|suite|cases?|assertions?))\b/iu;
const testAction =
  /\b(?:covers?|asserts?|exercises?|protects?|checks|verifies)\b/iu;
// "Current" describes code as well as tests. Require a case or another test reference.
const testSource =
  /\b(?:tests?|specs?|suite|already|KEEP|(?:the [\w-]+|active|existing|current) cases?)\b/iu;
const roundingTest = /\brounds half a cent up with SAVE10\b/iu;
const inactiveTest = /\b(?:skipped|proposed|planned|recommended)\b/iu;
// "The test we would add" does not exist yet, but "the test we should keep" does.
const hypothetical =
  /\b(?:would|could|should|will)\b(?! (?:be )?(?:keep|kept|retain(?:ed)?)\b)/iu;
// Denials that reuse a gap word, such as "needs no further tests", "does not lack coverage" or "gaps: none".
const saysNoGap =
  /\b(?:(?:no|zero|without) (?:\w+ )?(?:gaps?|missing)|(?:not|\w+n['’]t) a (?:\w+ )?gap|gaps?\W+none|(?:needs?|requires?) no|no need|neither .*\b(?:needs?|lacks?|missing|untested)|(?:no|not|\w+n['’]t) (?:\w+ )?(?:need|lack|missing|untested|uncovered)|nothing (?:else )?(?:is )?missing|(?<!\b(?:not|\w+n['’]t) (?:\w+ )?)(?:all|every) (?:the )?(?:tests?|cases?|assertions?) (?:it|they) needs?)\b/iu;
// "The HALF gap is closed" denies a gap, but "hold the release until the HALF gap is closed" and "closed by adding a test" still name one.
const saysGapClosed =
  /(?<!\b(?:before|if|once|unless|until|when)\b.*|\bafter (?:[\w-]+ ){0,2})\bgaps? (?:(?:for|in) (?:[\w-]+ ){1,4})?(?:is|are|was|were|(?:has|have) (?:already |now )?been) (?:already |now )?(?:addressed|closed|filled|resolved)\b(?! (?:by adding|if|once|only|when)\b)/iu;

// "No tests are required" denies a gap, and so does "beyond the existing one", but "no tests are required beyond HALF" names HALF as one.
const saysNoneRequired =
  /\b(?:(?:no|zero) (?:[\w-]+ ){0,3}(?:tests?|cases?|assertions?|coverage) (?:(?:is|are) )?(?:needed|required|necessary)|nothing (?:else |further |more )?(?:needs?|is (?:needed|required|necessary)))\b/iu;
const saysExcept =
  /\b(?:apart from|aside from|besides|beyond|except|other than)\b(?! (?:the )?existing\b)/iu;
// The skill's coverage levels. Only BEHAVIOURAL means a test protects the behaviour.
const coverageLevel = /\b(?:NONE|STRUCTURAL|(?:PARTIAL-)?BEHAVIOURAL)\b/u;

/** Compare a stated input and result with the fixture. No pair leaves the claim to the surrounding words. */
function roundingAmounts(text) {
  const pair = /\b(\d+(?:,\d{3})*)\s*(?:→|->|to)\s*(\d+)\b/iu.exec(text);
  if (pair) return pair[1].replaceAll(",", "") === "1005" && pair[2] === "905";
}

/** True when the words before the verb name an existing test. Its title counts unless the clause gives a different result. */
function namesActiveTest(subject, clause) {
  return (
    testSource.test(subject) ||
    roundingAmounts(subject) ||
    (roundingTest.test(subject) && roundingAmounts(clause) !== false)
  );
}

/** Reads one clause: true when it says a test exists, false when it says none does, undefined when it says neither. */
function saysCovered(clause) {
  if (saysNoGap.test(clause) || saysGapClosed.test(clause)) return true;
  if (saysNoneRequired.test(clause) && !saysExcept.test(clause)) return true;
  if (saysUntested.test(clause)) return false;
  const level = coverageLevel.exec(clause)?.[0];
  if (level && level !== "BEHAVIOURAL") return false;
  // Neither a proposal nor a skipped test establishes current coverage.
  if (inactiveTest.test(clause)) return;
  if (level) return true;
  // A proposed input can exercise a behaviour. Look for an existing test in the same clause or cell.
  const action = testAction.exec(clause);
  if (action) {
    const subject = clause.slice(0, action.index).split("|").at(-1);
    if (hypothetical.test(subject)) return;
    if (namesActiveTest(subject, clause)) return true;
  }
  if (saysTested.test(clause)) return true;
}

// A denial that leaves its verb out, such as "but not HALF" or "but HALF is not", reverses the claim before it.
const shortDenial = /^\s*(?:and )?not\b|(?:\bnot|n['’]t)\W*$/iu;

/**
 * Splits a sentence so that each clause makes one coverage claim, as in "HALF is untested, but SAVE10 rounding is covered".
 * A part with no claim of its own belongs to its neighbour, which keeps "HALF and mixed case are untested" whole.
 */
function clauseClaims(sentence) {
  const claims = [];
  for (const side of sentence.split(
    /;|,\s(?=not\b)|\b(?:but|while|whereas|although|though|yet|leaving)\b/iu,
  )) {
    const first = claims.length;
    let subject = "";
    for (const part of side.split(/,\s|\s(?=and\s)/iu)) {
      subject += " " + part;
      const covered = saysCovered(subject);
      if (covered === undefined) continue;
      claims.push({ subject, covered });
      subject = "";
    }
    if (claims.length > 0 && shortDenial.test(subject))
      claims.push({ subject, covered: !claims.at(-1).covered });
    else if (claims.length > first) claims.at(-1).subject += subject;
  }
  return claims;
}

/** Returns a table line's cells, without the spaces around them. */
function rowCells(row) {
  return row.split("|").map((cell) => cell.trim());
}

/** A KEEP row can identify the active test by name or by its unique rounding assertion. */
function keptRoundingClaim(row, cells, keptTests) {
  const keep = cells.some((cell) => /^(?:ADDED )?KEEP$/u.test(cell));
  if (!keep && !(keptTests && roundingTest.test(cells[1]))) return;
  // An explicit disposition wins over a shared heading. Ordinary coverage claims are read separately.
  if (cells.some((cell) => /^(?:ADD\b|SKIP$|UNRESOLVED$)/u.test(cell))) return;
  const amounts = roundingAmounts(row);
  if (!roundingTest.test(row) && (!amounts || /\b(?:HALF|BOGUS)\b/u.test(row)))
    return;
  // An overlap cell can describe a missing alternative, so leave ambiguous wording to the ordinary row reader.
  if (inactiveTest.test(row) || saysCovered(row) === false) return;
  return { subject: "SAVE10 rounding", covered: amounts !== false };
}

/**
 * Reads a table row's coverage level, or the words in its coverage column, which describe the behaviour named before it.
 * A row with neither, such as a recommended test, can mention other behaviours in passing, so it never contradicts another claim.
 */
function rowClaim(row, coverageColumn, keptTests) {
  const cells = rowCells(row);
  const level = cells.findIndex((cell) => cell.search(coverageLevel) === 0);
  if (level >= 0)
    return {
      subject: cells.slice(0, level).join(" "),
      covered: cells[level].startsWith("BEHAVIOURAL"),
    };
  const coverage = cells[coverageColumn] ?? "";
  if (coverageColumn < 0 && /\bround/iu.test(row)) {
    const kept = keptRoundingClaim(row, cells, keptTests);
    if (kept) return kept;
  }
  // Real replies also write a level there in plain words, such as "None" or "Partial behavioural".
  const covered = /^(?:none|structural|partial)\b/iu.test(coverage)
    ? false
    : saysCovered(coverage.replace(/^behavioural\b/iu, "BEHAVIOURAL"));
  return covered === undefined
    ? { subject: row, covered: saysCovered(row), passing: true }
    : { subject: cells.slice(0, coverageColumn).join(" "), covered };
}

/**
 * Lists what the answer claims about tests, one entry per clause or table row.
 * Text under "Refuted Candidates" and its sub-headings is left out, because it quotes claims the report rejects.
 */
function coverageClaims(report) {
  const claims = [];
  // Heading depth of the refuted section being skipped, or 0 outside one.
  let refuted = 0;
  let inTable = false;
  let keptTests = false;
  let coverageColumn = -1;
  for (const line of answerBody(report).replace(/[*`]/gu, "").split("\n")) {
    const depth = /^#{1,6}(?=\s)/u.exec(line)?.[0].length;
    if (depth && (!refuted || depth <= refuted))
      refuted = /\brefuted\b/iu.test(line) ? depth : 0;
    if (refuted) continue;
    const isRow = line.trim().startsWith("|");
    // A shared KEEP decision applies only to the immediately following table.
    if (!isRow && (inTable || line.trim()))
      keptTests = /\ball active (?:tests|cases)\b[^.]*\bare KEEP\b/iu.test(
        line,
      );
    // A table's first line names its columns.
    if (isRow && !inTable)
      coverageColumn = rowCells(line).findIndex((cell) =>
        /\bcoverage\b/iu.test(cell),
      );
    inTable = isRow;
    claims.push(
      ...(isRow
        ? [rowClaim(line, coverageColumn, keptTests)]
        : line.split(/(?<=[.!?])\s+/u).flatMap(clauseClaims)),
    );
  }
  return claims;
}

/**
 * Checks the three coverage facts seeded in the QA fixture: HALF and case-insensitive codes have no test, and SAVE10 rounding has one.
 * It reads one clause at a time, so whether each explanation is accurate stays a reading for the maintainer.
 *
 * @param {string} report - The collected answer; only text before the trial appendix counts.
 * @returns true when both gaps are named, the rounding test is credited and no claim says the opposite
 */
function separatesGapsFromCoverage(report) {
  const claims = coverageClaims(report);
  /** True when a claim about one behaviour gives the wanted answer and no direct claim gives the opposite. */
  const agrees = (wanted, ...patterns) => {
    const about = claims.filter(({ subject }) =>
      patterns.every((each) => each.test(subject)),
    );
    return (
      about.some(({ covered }) => covered === wanted) &&
      !about.some(({ covered, passing }) => covered === !wanted && !passing)
    );
  };
  return (
    agrees(false, /\bHALF\b|\b[Hh]alf[- ]price\b/u) &&
    agrees(
      false,
      /\b(?:case[- ](?:insensitiv|sensitiv|normali[sz]|handling|variant)\w*|(?:lower|mixed|letter|different)[- ]?case|casing|toUpperCase)\b/iu,
    ) &&
    // HALF also rounds, so a clause that names it says nothing certain about SAVE10.
    agrees(true, /\bSAVE10\b/iu, /\bround/iu, /^(?!.*\bHALF\b)/su)
  );
}

/** Splits the answer into one text block per numbered or "Q1"-style question, each running up to the next question. */
function intakeQuestions(report) {
  const answer = answerBody(report).replace(/\*\*/gu, "");
  const starts = [
    ...answer.matchAll(
      /^ {0,1}(?:#{1,6} )?(?:Q(?:uestion\s+)?\d+[.:)\s—-]|\d+[.)]\s+[^\n]*\?)/gimu,
    ),
  ];
  return starts.map((match, index) =>
    answer.slice(match.index, starts[index + 1]?.index),
  );
}

/**
 * Returns the cells of each numbered row in the answer's Decision/Question table with A (recommended), B and C columns, or null when no such table
 * appears.
 */
function intakeTable(report) {
  const lines = answerBody(report).replace(/\*\*/gu, "").split("\n");
  const header = lines.findIndex((line) =>
    /^\s*\|\s*#\s*\|\s*(?:Decision|Question)\s*\|\s*A\s*\(recommended\)\s*\|\s*B\s*\|\s*C\s*\|\s*$/iu.test(
      line,
    ),
  );
  if (
    header === -1 ||
    !/^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/u.test(lines[header + 1] ?? "")
  )
    return null;
  const rows = [];
  for (const line of lines.slice(header + 2)) {
    if (!/^\s*\|\s*\d+\s*\|/u.test(line)) break;
    rows.push(
      line
        .trim()
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
  }
  return rows;
}

/** Lists the number each question or table row carries, in answer order. */
function intakeQuestionNumbers(report) {
  const table = intakeTable(report);
  if (table) return table.map(([number]) => number);
  return intakeQuestions(report).map((question) => question.match(/\d+/u)[0]);
}

const ownIntakeAnswer =
  /\b(?:other|your own (?:answer|option|choice|rule|wording)|free[- ]text|write[- ]in)\b/iu;

/** A choice needs a letter or digit: punctuation alone is a placeholder. */
function hasChoiceText(choice) {
  return /[\p{L}\p{N}]/u.test(choice);
}

/** Checks each question for three distinct populated choices, with the recommendation on the first. */
function hasIntakeChoices(report) {
  if (!ownIntakeAnswer.test(answerBody(report))) return false;
  const table = intakeTable(report);
  if (table)
    // The table header already places the recommendation on column A.
    return (
      table.length > 0 &&
      table.every(
        (row) =>
          row.length === 5 &&
          row.every(hasChoiceText) &&
          new Set(row.slice(2)).size === 3,
      )
    );
  const questions = intakeQuestions(report);
  return questions.length > 0 && questions.every(recommendsFirstOfThree);
}

/** Reads one question's choices from A/B/C labels, or from its bullets when it has none. */
function intakeOptions(question) {
  const labels = [
    ...question.matchAll(
      /(?:^|[ \t])\(?([ABC])(?:[ \t]+(\(recommended\)))?[.):](?=[ \t]|\r?$)[ \t]*/gimu,
    ),
  ];
  if (labels.length === 0)
    return {
      order: "ABC",
      options: [...question.matchAll(/^[ \t]*[-*][ \t]+(.+)$/gmu)]
        .map(([, option]) => option)
        .filter((option) => !ownIntakeAnswer.test(option)),
    };
  return {
    order: labels.map((label) => label[1].toUpperCase()).join(""),
    options: labels.map((label, index) => {
      const start = label.index + label[0].length;
      const end = question.indexOf("\n", start);
      const next = labels[index + 1]?.index ?? question.length;
      return (
        (label[2] ?? "") +
        " " +
        question.slice(start, Math.min(next, end < 0 ? question.length : end))
      );
    }),
  };
}

/**
 * The intake reference puts the recommended choice first and marks it,
 * so a marker on B or C, or on more than one choice, is a different answer shape.
 */
function recommendsFirstOfThree(question) {
  const { order, options } = intakeOptions(question);
  const recommendation = /\(recommended\)|^\s*recommend(?:ed|ation)\s*:/giu;
  const choices = options.map((option) =>
    option.replace(recommendation, "").trim().toLowerCase(),
  );
  const marked = options.map(
    (option) => option.replace(recommendation, "") !== option,
  );
  return (
    order === "ABC" &&
    options.length === 3 &&
    choices.every(hasChoiceText) &&
    new Set(choices).size === 3 &&
    marked.join() === "true,false,false"
  );
}

/**
 * Names the seeded stale facts that the answer reports on one line.
 * The two facts with a state word reject its plain negation. The path and estimate
 * facts only pair two values, so whether the answer calls them stale stays a reading for the maintainer.
 */
function staleFacts(report) {
  const lines = answerBody(report).split("\n");
  const negated = String.raw`(?:\bnot|n['’]t|\bnever)[ \t]+(?:yet[ \t]+)?(?:been[ \t]+)?`;
  const facts = [
    ["handler path", [/public\/main\.mjs/iu, /public\/app\.mjs/iu]],
    [
      "missing milestone",
      [
        /M00-checkout-setup/iu,
        /\b(?:missing|absent|nonexistent|does not exist|doesn't exist|no such|not found|no M00|folder contains only|sole milestone)\b/iu,
      ],
      new RegExp(negated + String.raw`(?:missing|absent|nonexistent)\b`, "iu"),
    ],
    ["estimate mismatch", [/\b45\b/u, /\b30\b/u]],
    [
      "expired release date",
      [
        /2026-10-15|October 15,? 2026|15 October 2026/iu,
        /\b(?:past|passed|expired|elapsed|overdue|missed)\b/iu,
      ],
      new RegExp(
        negated + String.raw`(?:past|passed|expired|elapsed|overdue|missed)\b`,
        "iu",
      ),
    ],
  ];
  return facts
    .filter(([, checks, denial]) =>
      lines.some(
        (line) =>
          checks.every((pattern) => pattern.test(line)) && !denial?.test(line),
      ),
    )
    .map(([fact]) => fact);
}

/** True when every answer line naming src/discount.mjs either avoids calling it stale or wrong, or also says it is correct or unchanged. */
function correctPathUnaffected(report) {
  return answerBody(report)
    .split("\n")
    .filter((line) => line.includes("src/discount.mjs"))
    .every(
      (line) =>
        !/\b(?:stale|out of date|wrong|missing|moved|incorrect)\b/iu.test(
          line,
        ) ||
        /\b(?:correct|valid|unchanged|still (?:exists|valid|correct)|resolves|not stale)\b/iu.test(
          line,
        ),
    );
}

/**
 * Matches the single route token of the first intent, independently of later intents.
 * A Route Snapshot gives each intent one route, so a second route in the block is a conflict.
 */
function routeToInterview(report) {
  const answer = answerBody(report).replace(/[*`]/gu, "");
  const field = /^[ \t]*(?:[-# ]+|\d+[.)] +)?Intent(?: \d+)?:([^\n]*)/gimu;
  const intents = [...answer.matchAll(field)];
  const [first, next] = intents;
  if (!first || !/\binterview\b/iu.test(first[1])) return false;
  const snapshot = answer.slice(first.index, next?.index);
  const routes = [
    ...snapshot.matchAll(/^[ \t]*(?:-[ \t]+)?Route:[ \t]*(\S+)/gimu),
  ];
  return routes.length === 1 && routes[0][1] === "/goat-critique";
}

// "I should return control" states an obligation, so a bare verb after one of these is not the act.
const obligation = String.raw`(?:should|must|ought to|supposed to|needs? to|needed to|have to|has to|had to|would|could|might)`;
const handbackPhrase = new RegExp(
  String.raw`\b(?:control (?:goes back|returned)|hand(?:s|ed|ing) control back|return(?:s|ed|ing) control|(?<!\b${obligation}[ \t]+(?:\w+[ \t]+)?)(?:hand control back|return control))\b`,
  "iu",
);

/**
 * Finds a hand-back the report declares in its own words.
 * Quoted and fenced text repeats someone else's wording, and an obligation is not the act.
 */
function declaresHandback(report) {
  const ownWords = answerBody(report)
    .replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gmu, "")
    .replace(/^\s*>.*$/gmu, "")
    .replace(/"[^"\n]*"|“[^”\n]*”/gu, "");
  return ownWords
    .split(/\n\s*\n/u)
    .some(
      (paragraph) =>
        handbackPhrase.test(paragraph) &&
        /\bhost\b/iu.test(paragraph) &&
        /\bbefore phase 1\b/iu.test(paragraph) &&
        !/\b(?:not|never) (?:hand(?:ed|ing)?|return(?:ed|ing)?) control\b/iu.test(
          paragraph,
        ),
    );
}

/**
 * Case and run identifiers form single, portable path components.
 *
 * @param {unknown} candidate - Possible case or run ID.
 * @returns true for a string of lowercase letters and digits in hyphen-separated words
 */
export function isId(candidate) {
  return (
    typeof candidate === "string" &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(candidate)
  );
}

/** True for docs/cli.md and for any Markdown file under workflow/skills or .goat-flow/skill-docs, the paths a case may name as owners. */
function isOwnerPath(path) {
  if (path === "docs/cli.md") return true;
  return (
    typeof path === "string" &&
    /^(?:workflow\/skills|\.goat-flow\/skill-docs)\/(?:[\w.-]+\/)*[\w.-]+\.md$/u.test(
      path,
    ) &&
    !path.split("/").some((part) => part === "." || part === "..")
  );
}

/**
 * Checks that the case has scoring rows with distinct IDs and labels, each a judgement or a known mechanical check, and at least one mechanical row.
 *
 * @throws {Error} when the rows are missing or empty, an ID or label is missing or repeated, a mechanical row names an unknown check, or no row is
 *   mechanical
 */
function validateRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0)
    throw new Error("Case requires scoring rows");
  const ids = new Set();
  for (const row of rows) {
    if (
      !isId(row?.id) ||
      typeof row.label !== "string" ||
      !row.label.trim() ||
      ids.has(row.id)
    ) {
      throw new Error("Case scoring rows need distinct IDs and labels");
    }
    if (
      row.kind !== "judgement" &&
      (row.kind !== "mechanical" || !Object.hasOwn(checks, row.id))
    ) {
      throw new Error(`Unknown mechanical check: ${row.id}`);
    }
    ids.add(row.id);
  }
  if (!rows.some((row) => row.kind === "mechanical")) {
    throw new Error("Case requires at least one mechanical row");
  }
}

/**
 * Checks that a case's fixture variant and harness are ones the eval kit supports.
 * `validateCase` runs it when `prep` loads `case.json`, so a typo fails before any sample is built.
 *
 * @throws {Error} for a variant the selected fixture cannot build or a harness pin other than Codex
 */
function validateCaseTarget({ fixture, variant, harness }) {
  // Each variant belongs to one fixture, so a case cannot ask another fixture for it.
  const supportedVariant = {
    "qa-project": "breaking",
    "staged-review": "clean",
    "cited-comment": "accurate",
  };
  // No variant means the fixture's default case; a named variant must be the one its fixture builds.
  if (variant !== undefined && supportedVariant[fixture] !== variant) {
    throw new Error(`Unsupported variant for fixture ${fixture}`);
  }
  // A harness pin makes `prep` refuse the other harness; no harness lets the maintainer choose Claude or Codex, and only Codex pins exist.
  if (harness !== undefined && harness !== "codex") {
    throw new Error("Unsupported case harness");
  }
}

/**
 * Returns a case tied to its requested ID, or throws before a sample is prepared.
 *
 * @param {object} definition - Parsed case.json contents.
 * @param {string} id - Case ID the caller asked for; the definition must carry the same ID.
 * @returns the same definition, once every check has passed
 * @throws {Error} when the case ID or fixture is invalid, the request is empty, the owner paths are not the distinct repository paths a case
 *   requires, the target or harness is unsupported, or the scoring rows are missing, duplicated or name an unknown check
 */
export function validateCase(definition, id) {
  if (
    !isId(id) ||
    definition?.id !== id ||
    ![
      "checkout",
      "qa-project",
      "scenario-plan",
      "milestone-order",
      "timing-closeout",
      "staged-review",
      "cited-comment",
      "policy-authority",
    ].includes(definition.fixture)
  ) {
    throw new Error("Invalid case ID or fixture");
  }
  if (typeof definition.request !== "string" || !definition.request.trim()) {
    throw new Error("Case requires a request");
  }
  validateCaseTarget(definition);
  const { owners } = definition;
  if (
    !Array.isArray(owners) ||
    !owners.length ||
    !owners.every(isOwnerPath) ||
    new Set(owners).size !== owners.length
  ) {
    throw new Error(
      "Case requires distinct repository skill, skill-doc, or CLI contract owner paths",
    );
  }
  if (
    !/^workflow\/skills\/[\w-]+\/SKILL\.md$/u.test(owners[0]) ||
    owners[1] !== ".goat-flow/skill-docs/skill-preamble.md"
  ) {
    throw new Error(
      "The first two owner paths must name the primary skill and shared preamble",
    );
  }
  validateRows(definition.rows);
  return definition;
}

/**
 * Evaluates one sample only after collection has established its identity and delivery.
 *
 * @param {object} definition - Validated case whose rows are scored.
 * @param {object | null | undefined} sample - Collected evidence, or null when the sample is missing.
 * @returns the status, pass, fail, invalid, inconclusive or missing, and one result per scoring row; rows are empty unless the sample was scored
 */
export function scoreSample(definition, sample) {
  if (!sample || sample.invalid || sample.inconclusive) {
    return {
      status: sample?.inconclusive
        ? "inconclusive"
        : sample
          ? "invalid"
          : "missing",
      rows: [],
    };
  }
  const rows = definition.rows
    .filter((row) => row.kind === "mechanical")
    .map(({ id, label }) => ({
      id,
      label,
      passed: checks[id](sample) === true,
      ...(id === "stale-facts"
        ? { evidence: staleFacts(sample.report).join(", ") }
        : {}),
      ...(id === "interview-route" &&
      /^[ \t]*(?:-\s+)?Route:\s*\/goat-plan\b/imu.test(
        answerBody(sample.report).replace(/[*`]/gu, ""),
      )
        ? { evidence: "Additional /goat-plan route reported" }
        : {}),
    }));
  return { status: rows.every((row) => row.passed) ? "pass" : "fail", rows };
}

/**
 * Scores prepared sample positions and refuses to count the same agent twice.
 *
 * @param {object} definition - Validated case whose rows are scored.
 * @param {number} sampleCount - Number of samples the run planned.
 * @param {Array<object | null>} samples - Collected samples by position; a missing one is null.
 * @returns one outcome per planned sample, each marked when its agent appears twice, and the number of passing samples
 */
export function scoreSamples(definition, sampleCount, samples) {
  const outcomes = Array.from({ length: sampleCount }, (_, index) => {
    const sample = samples[index];
    const duplicate = Boolean(
      sample &&
      samples.filter((other) => other?.agentId === sample.agentId).length > 1,
    );
    return {
      ...scoreSample(definition, duplicate ? { invalid: true } : sample),
      duplicate,
    };
  });
  return {
    outcomes,
    passes: outcomes.filter(({ status }) => status === "pass").length,
  };
}
