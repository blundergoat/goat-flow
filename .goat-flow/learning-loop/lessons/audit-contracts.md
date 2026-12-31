---
category: audit-contracts
last_reviewed: 2026-12-31
---

**Scope:** The audit's own contracts - skip semantics, renderer defaults for new report fields, repair paths sourced from target evidence, and boundary behaviour of inverse metrics. Tests that pin wording and serialization are [contract-testing.md](contract-testing.md); the CLI surface is [cli-contracts.md](cli-contracts.md).

## Lesson: Artifact scanners need explicit mirror maps and command grammar controls

**Status:** active | **Created:** 2026-07-12
**Decision changed:** Resolve an artifact reference through the authoritative mirror table rather than a directory naming convention, and distinguish executable grammar from product prose before flagging a removed command.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 1 | **Latest occurrence:** 2026-07-12
**Merged:** 2026-09-05 - six plan-parsing, human-gate, lifecycle-baseline, and negative-proof recurrences moved to the entries that own them in `.goat-flow/learning-loop/lessons/milestone-accounting.md` and `.goat-flow/learning-loop/lessons/verification.md` (the three plan-parsing recurrences moved again on 2026-11-30, to `.goat-flow/learning-loop/lessons/milestone-estimates.md`); none of them were artifact-scanner incidents.

**Prevention:** Resolve artifact references through the exact installed-to-canonical mirror map before applying any path convention. Removed-command checks must distinguish executable code-span and shell grammar from product prose, with paired positive and negative fixtures. Run the live combined audit after focused tests, because real documentation supplies exceptions synthetic fixtures miss. Evidence anchors: `src/cli/audit/check-artifact-integrity.ts` (search: `SHARED_ARTIFACT_MIRRORS`), `src/cli/audit/check-factual-claims.ts` (search: `REMOVED_COMMAND_CHECKS`), `test/integration/audit-drift-artifact-integrity.test.ts` (search: `resolves installed shared-document paths`).

**What happened:** The first live artifact-integrity audit failed two valid files after focused fixtures were green. The check resolved references to the installed `.goat-flow/skill-docs/skill-quality-testing/README.md` by directory convention to a nonexistent canonical `skill-quality-testing/README.md`, although the explicit mirror map installs that README from `skill-quality-testing.md`. The removed-command scanner separately treated prose about goat-flow check IDs as an invocation of the retired `check` command.

**Root cause:** Common path and token shapes were validated without pressure-testing the repository's exceptional source-to-install mapping or a producer-language prose control, even though the authoritative mirror table and CLI registry were both available.

---

## Lesson: Audit check skip semantics need both unit and integration fixture updates

**Status:** active | **Created:** 2026-05-20
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-07-13

**Prevention:** When changing an audit check from optional/skippable to mandatory, grep for both the check id and `skip?.` before verification. Update unit report expectations and integration `BuildCheck` assertions in the same edit, then run `npm run typecheck` before `npm test`. Evidence anchors: `src/cli/audit/check-goat-flow.ts` (search: `instruction-file-skill-docs-pointer`), `test/integration/audit-build.test.ts` (search: `fails when the project has no shared reference/playbook pack`).

**What happened:** While making `instruction-file-skill-docs-pointer` fail when the shared skill-docs/playbook pack is absent, I updated the focused unit test, but the first full `npm test` run still failed four `test/integration/audit-build.test.ts` cases. The integration fixture still asserted `skillDocsCheck.skip?.(ctx)` was `false` or `true`; the production check was now correctly non-skippable and returned `undefined`.

**Root cause:** I treated the unit audit report contract as the only caller. Integration tests also assert the lower-level `BuildCheck` shape, including optional `skip` behavior. Removing the skip gate also left unused directory constants that `npm run typecheck` caught before the full suite.

**Recurrence update (2026-07-13):** The change added two required session-README gitignore exceptions. The live audit passed, but the first integration run failed because `HEALTHY_GOAT_FLOW_GITIGNORE` and the audit-command project writer still modeled the old contract. Updating both healthy fixtures cleared the exact 95-test suite.

---

## Lesson: Additive audit report fields need renderer defaults

**Status:** active | **Created:** 2026-05-17
**Severity:** INTEGRATION
**Incident count:** 3 | **Latest occurrence:** 2026-08-10

**Prevention:** When adding fields to `AuditReport` or other shared CLI/dashboard payloads, grep for direct renderer/reader fixture construction and either update every fixture or make consumers default missing additive fields. Evidence anchors: `src/cli/audit/render.ts` (search: `Array.isArray(report.enforcement)`), `test/contract/command-phrases.test.ts` (search: `renderAuditText does not mention scan`).

**What happened:** Adding `AuditReport.enforcement` and updating the main audit fixtures left an older contract fixture that called `renderAuditText` with a minimal report object lacking the new field. The first full `npm test` run failed because the text renderer had become stricter than historical report-shaped fixtures.

**Root cause:** I treated an additive report field as universally present at every renderer call site. Tests had multiple report construction paths, and I updated only the obvious unit helper before the full suite.

**Recurrence update (2026-07-31):** The first JSON proof queried pass findings on a per-check result, but `toCheckResult` exposes status/details there and aggregates pass findings under the owning concern. Inspect the output mapper before scripting field-level proof. Evidence: `src/cli/audit/harness-scoring.ts` (search: `function toCheckResult`).

**Recurrence update (2026-08-10):** I added required `hookCoverage` data to the main audit builders but missed two direct renderer fixtures. The full suite found both because the source typecheck does not inspect those test-only object literals. Completing `hookCoverage` in the contract fixture and shared scoring helper restored terminal and Markdown rendering. Evidence anchors: `test/contract/command-phrases.test.ts` (search: `hookCoverage:`) and `test/unit/audit-command/helpers.ts` (search: `This minimal fixture selects no agent surfaces`).

---

## Lesson: Repair paths must come from target evidence, not rule provenance

**Status:** active | **Created:** 2026-07-14

**Decision changed:** Resolve repair files from failure copy, selected-agent detail, or one unambiguous target path before generic provenance. | **Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** For user-facing remediation, test action text and evidence paths together on an empty selected-agent target. Never convert normative or multi-agent provenance into a repair path without target-specific disambiguation. Evidence anchors: `src/cli/diagnostics/readiness-report.ts` (search: `blockerEvidencePath`), `test/unit/readiness-report.test.ts` (search: `selects the target path named by the failure`).

**What happened:** The first empty-target readiness run displayed `Create AGENTS.md (CLAUDE.md)`. The action named the Codex instruction file, but the citation came from a multi-agent provenance list and pointed at Claude's file.

**Root cause:** I treated the first provenance path as the user's repair location. Audit provenance can explain where a rule comes from or list every supported agent surface; neither proves which target file the selected user must change.

**Fix:** `blockerEvidencePath` now prefers a path named in the failure, then selected-agent structured detail, then exactly one target path. A regression fixture keeps `AGENTS.md` selected when provenance also lists `CLAUDE.md` and Copilot instructions.

---

## Lesson: Audit fixture expectations must follow detector semantics

**Status:** active | **Created:** 2026-05-27 | **Merged during:** learning-loop consolidation | **Evidence:** ACTUAL_MEASURED
**Severity:** CORRECTNESS
**Incident count:** 7 | **Latest occurrence:** 2026-12-19

**Prevention:** For fixture-driven audit tests, reproduce the failing audit/check output first, capture the current check ids, then update test assertions and fixture metadata together. A healthy virtual filesystem must also satisfy every newly enforced content invariant; existence-only stubs are no longer healthy after a content detector lands. Do not trust older expected ids or fixture bodies after check-contract work. Recurrence anchor: `test/fixtures/projects/index.ts` (search: "healthyPlaybook").

**What happened:** Historical scanner/rubric changes and current audit detector changes both invalidated "known failing" fixture expectations even when the implementation was correct. The failure mode recurs whenever a check is renamed or tightened, or when responsibility moves to a different detector.

**Root cause:** I treated expected check ids as stable facts instead of outputs of the current detector contract.

**Recurrence 2026-12-19:** I expected a missing guide to produce a zero in the dashboard test. The fixture also told the agent to run a check. Verification earned its full weight of 15, while Discoverability earned zero out of 10, giving 60 overall. Assert the contributing categories first. A separate case with a bare command reference now checks zero. See `test/integration/dashboard-instruction-evaluator.test.ts` (search: `withholds private instruction content`) and `src/cli/quality/instruction-evaluator.ts` (search: `scoreInstructions`).

**Recurrence 2026-10-08:** Adding the exact `credentials.json` deny pair to the Claude template broke the Git-credentials isolation test, which inherited the template but removed only key-extension rules. The audit already accepted a dedicated credentials path as alternative coverage. Removing that alternative from this negative fixture restored its intended isolation without changing the audit contract. When fixtures derive from a live template, review every inherited positive condition before expecting a negative result. Evidence: `src/cli/facts/agent/settings.ts` (search: `const hasKeys`), `test/unit/audit-command/codex-settings.test.ts` (search: `Exclude the audit's other key/credential alternatives`).

**Recurrence update (2026-09-04):** The change added a content invariant for an installed optional security policy. Focused tests and the live audit passed, but `publish:check` exposed two older healthy-project fixtures that declared the policy present without its route: the shared `stubFS` returned no code-map content, then the consumer lifecycle overwrote both orientation files without the policy path. Keeping the policy present and adding its route to each fixture restored the integration contract. Evidence anchors: `test/fixtures/projects/index.ts` (search: `A present optional policy remains discoverable`), `test/integration/setup-quality-lifecycle.test.ts` (search: `Optional security policy`), and `src/cli/audit/check-goat-flow.ts` (search: `installedSecurityPolicyDiscoveryFailure`).

**Recurrence 2026-09-30:** The first focused run exposed stale prior-refutation wording, a rubric helper import inserted inside a comment by a first-text-match edit, assertions against model field names instead of CLI `setup_delta`/`system_delta`, and an assumed directory that strict save rejection never creates. Read the serializer and fixture setup, use syntax-bound import edits, and assert the rejected state actually owned by the saver. The corrected slice reported `ℹ pass 162` and `ℹ fail 0`. Evidence: `test/unit/quality-report-contract.test.ts` (search: `retains more than three short prior refutations`), `test/unit/quality-subcommands.test.ts` (search: `parses ${name} as legacy and rejects it under current schema rules`), and `test/integration/quality-history-diff.test.ts` (search: `suppresses setup/system deltas`).

**Recurrence 2026-10-01:** Plain-label score fixtures missed JSON keys, Markdown labels and serialized axis names. A source-renderer probe leaked five prior values; adding those formats to the shared filter restored isolation while retaining dates, counts and claims. The focused boundary suite reported `ℹ pass 13` and `ℹ fail 0`. Evidence: `src/cli/prompt/compose-quality-common.ts` (search: `scoreFreePriorText`) and `test/unit/quality-prior-summary-boundary.test.ts` (search: `removes JSON, Markdown and serialized score labels`). Probe realistic representations as well as ordinary labels before claiming score isolation.

The review authority capture also refused Git text-conversion attributes. Explicit raw-file selection retained source authority, but nested repositories under local logs and scratchpad prevented a complete execution fingerprint. Keep those limits visible; separate ordinary implementation checks from authority-bound review gates rather than granting missing evidence a pass. Evidence: `src/cli/review-content-conversion.ts` (search: `requireRawComparison`) and `src/cli/review-validate-anchors.ts` (search: `live review paths cannot enter nested repositories`).

The full gates then caught an unsupported standalone `Evidence` metadata label and a test matrix that exceeded the 1000-substantive-line limit by four lines. Use the parser's supported inline metadata shape and remove repeated matrix fields without dropping assertions. Evidence: `src/cli/learning-loop-index/parse-bucket.ts` (search: `INLINE_ENTRY_METADATA_LABELS`) and `test/unit/quality-subcommands.test.ts` (search: `Object.keys(override)`).


**Recurrence 2026-10-01 (second pass):** The passing score-isolation fixture still omitted linking-word phrases and camel-case total labels. Runtime probes retained the old numbers in `Setup total of 93`, `System scored at 84`, `Accuracy was rated 23` and `setupTotal: 91`. Extending the existing composition matrix produced 12 passing tests and one failure before the fix, then 13 passes and zero failures after the filter accepted those representations. The same case retains the claim text, date and case counts across both agents and all four modes. Evidence: `src/cli/prompt/compose-quality-common.ts` (search: `scoreFreePriorText`) and `test/unit/quality-prior-summary-boundary.test.ts` (search: `Setup total of 91`). Include linking phrases and producer field spelling in representation probes before claiming old scores are absent.

---

## Lesson: Generic skill quality rules must be portable outside goat-flow

**Status:** active | **Created:** 2026-05-27 | **Merged during:** learning-loop consolidation

**Prevention:** Every generic skill-quality rule must be satisfiable by a standalone skill with no goat-flow files present. Framework inheritance can be credited only for installed artifact paths that actually compose the shared references. Evidence anchors: `src/cli/quality/skill-quality-metrics.ts` (search: `no prerequisites or operating context`) and `src/cli/quality/skill-quality-upload.ts` (search: `standalone artifact`).

**What happened:** The skill-quality evaluator treated `.goat-flow/skill-docs/skill-preamble.md` and the goat-flow Proof Gate as universal requirements, then told uploaded standalone skills to inherit them. The user objected: external skills may never run inside goat-flow.

**Root cause:** The quality rules mixed installed goat-flow skills with generic uploaded/non-goat-flow skills.

---

## Lesson: Quality-report recommendations need ADR reconciliation before gate changes

**Status:** active | **Created:** 2026-05-27 | **Merged during:** learning-loop consolidation
**Incident count:** 2 | **Latest occurrence:** 2026-10-04

**Prevention:** Before implementing recommendations that change audit status, scoring, or setup gates, reconcile the suggestion against current ADRs and lessons. If the report is right about presentation but wrong about gating, preserve the pass/fail contract and add an explicit limit, warning, or prompt note instead. Evidence anchors: `src/cli/audit/audit.ts` (search: `addNonGatingEvidenceLimits`) and `src/cli/prompt/compose-quality-common.ts` (search: `metrics=${concern.metrics}`).

**What happened:** Four same-agent harness quality reports correctly observed that several concern signals were partly structural, then suggested making missing post-turn hooks, task-state semantics, or learning-loop capture hard failures. Current ADRs and lessons showed some of those weak signals were deliberate product contracts.

**Root cause:** Quality reports detect weak presentation, but they do not automatically know which non-gating limits are intentional.

**Recurrence 2026-10-04:** An improvement report recommended removing hook version stamps, passing the drift audit on declared anchors, and having the installer add missing credential-store denies. It had skipped the decisions INDEX search; the now-removed ADR-052-define-hook-trust-evidence-and-results and ADR-058-managed-accepted-delta-seam, with ADR-065, covered all three at the time. An independent review and a second pass caught it before any milestone was planned. Reconcile when writing a recommendation, not only when implementing one. Evidence: `src/cli/audit/check-goat-flow.ts` (search: `const hookVersionCurrent`) and `.goat-flow/learning-loop/decisions/ADR-065-content-shape-secret-denies.md` (search: `a normal install does not silently add those denies`).

---

## Lesson: Inverse metrics need monotonic boundary tests

**Status:** active | **Created:** 2026-07-18
**Decision changed:** When a score names an inverse quantity such as uncovered fraction, verify both endpoint meaning and monotonic direction before trusting the formula.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Pin inverse metrics with endpoint and monotonic assertions: no coverage must maximize uncovered fraction, full behavioural coverage must make it zero, and the value must decrease at every intermediate level as coverage improves. Re-run application scenarios with varied risk/coverage combinations rather than checking one literal sequence. Evidence: `workflow/skills/goat-qa/SKILL.md` (search: `Risk × uncovered fraction`) and `test/contract/skill-hardening-skills-2.test.ts` (search: `uncovered fraction must decrease`).

**What happened:** goat-qa A4 called its multiplier `uncovered fraction` but assigned NONE=0 and BEHAVIOURAL=1.0. The formula therefore ranked a CRITICAL fully covered path above a HIGH path with no coverage. Two isolated RED evaluators preserved the bad result because the explicit arithmetic and release-pressure framing outweighed the contradictory metric name.

**Root cause:** The priority matrix classified buckets correctly, so tests covered bucket membership without checking the independent numeric ranking's direction. The prose label and constants could disagree while every matrix assertion remained green.

---

## Lesson: Mandatory specialist phases need admission and unavailable fallbacks

**Status:** active | **Created:** 2026-07-18
**Decision changed:** A required specialist phase must define admissible independence, authorization, return shape, and non-blocking unavailable behavior beside the trigger.
**Trigger phase:** SCOPE

**Prevention:** Put admission and failure behavior next to every mandatory orchestration trigger: independent tool/reviewer, named failure class, structured return, current-session authorization, bounded attempts, and an explicit unavailable outcome that preserves uncertainty without waiting. Evidence: `workflow/skills/goat-security/SKILL.md` (search: `same-context self-review is inadmissible`, `specialist-unavailable`) and `test/contract/skill-hardening-security-1.test.ts` (search: `defines goat-security specialist admission and unavailable fallback`).

**What happened:** goat-security required a narrow specialist cross-check when Full Assessment triggers fired but did not define who qualified, whether delegation was authorized, what evidence the specialist returned, or what happened when none was available. In isolated RED runs, one evaluator counted same-context rereading as the specialist while another blocked release indefinitely.

**Root cause:** The word `required` supplied urgency without an executable orchestration contract. Agents filled the four missing decisions differently under release pressure, so the same prose permitted both false independence and unnecessary blocking.

## Lesson: Verify the capture mode and output contract before encoding assessment evidence

**Status:** active | **Created:** 2026-09-13
**Severity:** INTEGRATION
**Decision changed:** Run the documented capture shape and inspect the produced fields before prescribing it or asserting its terminal labels.
**Trigger phase:** ACT | **Caught at:** VERIFY
**Incident count:** 5 | **Latest occurrence:** 2026-11-13

**Prevention:** Use the existing command contract against the actual project before embedding it in an assessment prompt. For live hooks, map each required observation to a capture channel before requesting launch approval: event input, production output and exit, and the subsequent model response need separate evidence. A sibling observer cannot supply the production result. Read the exact provider clean-result contract before asserting a JSON shape; empty output with exit zero is valid for Codex Stop. Send terminal shortcuts separately from Enter, then inspect the native state before prompts. Distinguish unsupported capture from failed assessment, and use explicit named fields at TypeScript boundaries instead of assuming array indexes exist. For compiler-backed consumer checks, use each source project's own TypeScript configuration and derive removed declarations from the compared source bytes before asserting their count.

**What happened:** Quality-process work first tried a worktree snapshot, which refused this repository's content-conversion settings. The documented raw `area` capture succeeded. Typecheck also rejected possibly undefined snapshot endpoints, and a persistence regression initially expected `grounding:` while the renderer emitted `assessment:`. Reading the owning paths corrected each assumption before the repository gates ran.

**Evidence:** `docs/cli.md` (search: `live comparisons needing content conversion`), `src/cli/quality/schema-assessment.ts` (search: `parseSnapshotFingerprint`), `src/cli/quality/history-render.ts` (search: `assessment:`), and `test/integration/quality-assessment.test.ts` (search: `retains recommendations and provenance through real save`).


**Recurrence 2026-09-18:** The Codex 0.154.0 Stop capture reached two trusted active handlers, returned the clean-control reply and saved nine live input field names. The packet retained only a sibling observer, so neither that event nor the inspected native transcript established the production handler's completion result. The agent stopped before the conflict trial and retained an inconclusive result. Native review also required restoring the two approved handlers after batched shortcut/Enter input temporarily toggled them off; both were active before the prompt. Contract owners: `src/cli/hook-contracts.ts` (search: `HookProviderCaptureEvidence`, `resultDelivery`, `modelResultVisibility`) and `workflow/hooks/hook-provider-adapters.mjs` (search: `adaptStopResult`). No provider defect or support promotion was established.

**Recurrence 2026-09-18 (clean-output assertion):** The revised recorder forwarded the direct clean command's empty stdout, empty stderr and exit zero unchanged. The comparison helper nevertheless tried to decode clean stdout as JSON and failed. `workflow/hooks/hook-provider-adapters.mjs` (search: `adaptCleanResult`) explicitly returns those empty channels for Codex Stop. Correcting only the helper expectation and repeating the clean comparison verified the contract; the conflict comparison also preserved both output streams and exit. The subsequent live capture delivered the conflict finding, received a one-file model repair and completed cleanly. This establishes the reviewed instrumented capture, not forced-timeout recovery or other provider modes.


**Recurrence 2026-10-01 (review helper):** The consumer helper combined dashboard files with CLI compiler settings, so classic browser globals appeared to have only local references. A revised helper then asserted five removed functions, but the compared source contained four; a follow-up diagnostic also failed to parse. The agent stopped patching that helper, reread the two compiler configurations and the actual declaration diff, then reran separate native programs with import-alias and awaited-import destructuring resolution. The completed receipt includes the live dashboard decoder caller and both CLI/server history callers. Evidence: `tsconfig.json` (search: `src/dashboard`), `tsconfig.dashboard.json` (search: `isolatedModules`), `src/dashboard/dashboard-setup-quality.ts` (search: `.map((row) => readQualityHistoryRow(row))`). The final preflight then rejected the added gitignored receipt citation as a durable evidence anchor. The entry now cites the tracked configuration and decoder caller; task-local execution receipts remain in the milestone. These were helper-evidence failures; no product behavior changed.

**Recurrence 2026-11-13 (capture checks):** Two local checks imposed a different contract on valid capture inputs. A Python text read normalized a Windows fixture's CRLF bytes before comparing them with the packet. A review-index builder then assumed that Windows and WSL transcript extracts put their raw-source hash in the same field. Both checks stopped before their dependent writes. Reading the fixture without newline conversion and inspecting both extract shapes corrected the checks; the approved packets and capture evidence did not change. Preserve bytes when checking a digest-bound fixture, and inspect each producer's actual fields before aggregating its output. The capture metadata contract is `src/cli/hook-provider-captures.ts` (search: `artifactSha256`).

## Lesson: A path scan over source files reports test data as calls

**Status:** active | **Created:** 2026-11-25
**Decision changed:** Before a content rule treats a path string as a call, limit it to files that execute commands (shell scripts, workflow YAML, package scripts) and run it against this repository's own tree.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** A string literal in `.mjs` or `.ts` source is as often fixture data as a command, and the content scan fails on any warning, so one fixture can turn a project's audit red. Scope caller scans by file kind, pin a quiet fixture-string case, and run `goat-flow audit . --check-content` on this repository before calling the rule done. Evidence anchors: `src/cli/retired-paths.ts` (search: `const SHELL_SCRIPT`), `test/unit/retired-hook-self-test.test.ts` (search: `a lesson and a Node fixture string stay quiet`), `src/cli/audit/audit-content.ts` (search: `warnings === 0 ? "pass" : "fail"`).

**What happened:** A new rule reporting calls of retired hook paths first scanned every file under `scripts/`. Its own repository's content audit then failed on two JSON strings in a dashboard profiling script that writes a fake old-layout project. Limiting the scan to shell scripts, workflow YAML and `package.json` cleared it, and the real pre-upgrade project still showed every CI, preflight and instruction call.

## Lesson: A warning folded into an existing check inherits that check's failure impact

**Status:** active | **Created:** 2026-11-25
**Decision changed:** Before recommending which existing harness check should carry a new warning, read that check's type and `failureImpact` and state the audit outcome a failure produces.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** An advisory check fails its whole concern unless it declares `failureImpact: "score-only"`, and impact is set per check, not per finding. A warning meant to inform must go in a score-only check, or it fails the audit for every project that has the gap. Evidence anchors: `src/cli/audit/harness-scoring.ts` (search: `export function classifyCheckImpact`), `src/cli/audit/harness/check-constraints.ts` (search: `function claudeAttributionGaps`).

**What happened:** A missing-attribution warning was first recommended for, and built into, the commit-guidance check because the topic matched. That check blocks, so a real upgraded project without the three values would have failed its audit, though install never adds them. The impact was read only when a probe showed advisory failures marked scope-failing. The warning moved to the score-only settings check after the owner chose again.

## Lesson: A new harness check ID moves count claims in files outside the approved docs

**Status:** active | **Created:** 2026-11-25
**Decision changed:** Before proposing a new audit check ID, run the content audit once with the check registered and list every file whose count it flags, so the scope question names them up front.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** Check counts are claimed in docs, the landing page, the dashboard About page, the glossary, the architecture and code-map files, CONTRIBUTING and registry tests. `node --import tsx src/cli/cli.ts audit . --agent claude --check-content` names each stale claim; `test/unit/provenance-types.test.ts` (search: `expectedRegisteredCheckCount`) and `test/unit/audit-command/scoring-model.test.ts` (search: `keeps unrelated concern scores`) pin the registry size and a concern score. Evidence anchors: `src/cli/audit/check-factual-claims.ts` (search: `harness checks across 5 concerns`).

**What happened:** A score-only warning needed its own check, because the only score-only check covered another concern. Approval covered `docs/` edits, but the content audit then flagged stale counts in four files outside that area, one of them a protected boundary, and three tests failed on the registry size. Work stopped for a second approval that one command at scope time would have avoided.

## Lesson: A finding that quotes a target file's text must pass the single-line character policy

**Status:** active | **Created:** 2026-11-25
**Decision changed:** When a check copies text from the audited project into a finding, strip it with the shared single-line policy before it reaches a message.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Harness findings reach terminal output unfiltered, and a target checkout is untrusted input. Apply `UNSAFE_SINGLE_LINE_CHARACTER` from `src/cli/terminal-safe-text.ts` (search: `export const UNSAFE_SINGLE_LINE_CHARACTER`) globally, as `src/cli/audit/harness/check-release-stamp.ts` (search: `UNSAFE_HEADING_CHARACTERS`) does, and add a test case with an escape and a bidirectional override.

**What happened:** A new check quoted an instruction file's first heading in its finding. A review probe put an ESC sequence and a right-to-left override in the heading, and both reached the finding text, so a crafted checkout could rewrite or reorder a line of the auditor's terminal. The heading now passes through the shared policy, and a test pins it.

