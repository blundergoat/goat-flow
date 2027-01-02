# Skills

Use `/goat` to choose a workflow or invoke one of the seven `goat-` skills directly. The agent loads each skill's instructions on demand.

Agents use the [UI/UX design playbook](../workflow/skills/playbooks/ui-ux-design.md) for web UI requests, even “Tidy this table and keep the depot filter.” `/goat-plan` defines what must still work, `/goat-review` checks usability, accessibility and recovery, and `/goat-qa` selects checks such as filtering, opening a row and returning to the same results. You can also ask for the change directly. Screenshots alone use the browser guides.

After an upgrade, run `goat-flow audit .`. The installer preserves your project instructions. If the audit flags a missing web UI rule, add the suggested text under READ in each file it names for that rule.

## Skill Quality Surfaces

The Skills page separates three quality verbs:

| Verb | Surface | What it does |
|------|---------|--------------|
| **Audit** | Installed skills and references | Deterministic structure score, classification confidence, metric breakdown, and recommendation. |
| **Evaluate** | Draft markdown | Deterministic score and improvement tips for pasted/uploaded content. Read-only. |
| **Assess** | Runner session | LLM semantic review launched from **Assess in Runner**. Advisory only. |

The runner starts from the deterministic baseline and scores Clarity, Examples, Focus, Coherence, and Misuse / Limits from 1 to 5 where applicable. Misuse / Limits checks whether the skill tells an agent when to skip it, which shortcuts are forbidden and where to take related work.

The prompt includes anti-bias guidance and asks for a `ship` / `revise` / `block` decision in a final fenced JSON verdict. The verdict stays in the runner output. The dashboard does not save or display it.

```mermaid
flowchart LR
    User["User input"] --> Dispatcher["/goat\n(dispatcher)"]
    Dispatcher --> Debug["/goat-debug"]
    Dispatcher --> Plan["/goat-plan"]
    Dispatcher --> Review["/goat-review"]
    Dispatcher --> Critique["/goat-critique"]
    Dispatcher --> QA["/goat-qa"]
    Dispatcher --> Security["/goat-security"]
    Dispatcher --> Clarity["/goat-clarity"]
    User --> Clarity
```

| Skill | Purpose | Hard Gate | When to Use |
|-------|---------|-----------|-------------|
| [/goat](#goat---dispatcher) | Route to the right skill | None | When intent is ambiguous; skip for simple implementations (the no-skill fast path in `skill-preamble.md`) |
| [/goat-debug](#goat-debug) | Diagnosis-first debugging + investigate mode + browser evidence | No fixes until human reviews diagnosis | Bug or test failure, UI issues, exploring unfamiliar code |
| [/goat-plan](#goat-plan) | Milestone planning with claim-based Proof | Human approval closes every milestone and the final plan | Create, update, reconcile or resume plans |
| [/goat-review](#goat-review) | Structured code review + quality audit | Negative verification before presenting findings | Before merging, quality audits |
| [/goat-critique](#goat-critique) | Multi-perspective critique of any artifact; planning interviews | Critique runs only with delegated sub-agents; asks you everything once, after the report | High-stakes decisions, plans, assessments |
| [/goat-security](#goat-security) | Threat-model-driven security assessment | MUST re-check framework/tooling mitigations before flagging findings | Before releases, after dependency changes, during audits |
| [/goat-qa](#goat-qa) | Testing gap analysis, existing-test runs, browser checks, fix replay and manual scenario lists | Runs existing checks, prioritizes browser journeys, explains skips and replays fixes. On request, writes a ranked list of manual test scenarios to approve and a results file. Reports testing gaps and plans without writing tests. | After a milestone or 30-60 min of coding |
| [/goat-clarity](#goat-clarity) | Bounded comment, documentation, naming, and private-placement remediation | Freezes writable paths before editing; an enumerated public-name rename set needs a second Scope v2 approval | When selected source code needs a clarity pass without behaviour changes |

---

## Choosing the Right Skill

| Situation | Skill | Why not the others |
|-----------|-------|--------------------|
| "Are there security issues?" | /goat-security | Threat-model-driven scan with framework verification |
| "This test is failing, why?" | /goat-debug | Need diagnosis before fixing |
| "How healthy is this module?" | /goat-review (audit mode) | Systematic scan, not a single bug |
| "How does this subsystem work?" | /goat-debug (investigate mode) | Understanding before changing |
| "I'm new to this project" | /goat-debug (investigate mode) | Progressive depth reading + orientation |
| "How should we build this feature?" | /goat-plan | Planning before implementing |
| "Are these changes safe to merge?" | /goat-review | Reviewing changes, not finding new issues |
| "How do we verify coverage for this work?" | /goat-qa | Risk-based testing gap analysis, plus a run of the project's existing checks |
| "The UI is broken / rendering wrong" | /goat-debug | Browser evidence capture via browser-use CLI |
| "Is this bug fix verified?" | /goat-qa | Replays the recorded failure and runs regression checks. For an approved D3 fix, resume `/goat-debug` at D4. |
| "What should I manually test for this change?" | /goat-qa | Writes a ranked scenario list to approve, tests the approved rows, then writes a results file |
| "Is this diff/PR verified?" | /goat-review | Two-pass review with Review Integrity |
| "Is this plan/assessment sound?" | /goat-critique | Multi-perspective critique before shipping |
| "Interview me before we plan this" | /goat-critique | Asks about open choices, then hands the answers to `/goat-plan`, which saves the plan unless you want it in chat |
| "Bring these comments and names up to standard" | /goat-clarity | Applies a bounded remediation pass instead of returning review findings |

---

## /goat - Dispatcher

Type `/goat` followed by what you need. If you name a skill, it gets your complete brief and handles intake immediately. A lone named request needs no Route Snapshot.

```mermaid
flowchart TD
    Input["User input"] --> Each["Take each request in order"]
    Each --> Explicit{"Named goat-* skill?"}
    Explicit -->|Yes| Alone{"Only request?"}
    Alone -->|Yes| Execute["Load target skill's Step 0"]
    Alone -->|No| Snapshot["Show intent and route"]
    Explicit -->|No| Outcome{"What does the user need?"}
    Outcome -->|Simple fact| Answer["Answer directly"]
    Outcome -->|Inferred skill| Gather["Check Ask First boundaries"]
    Outcome -->|Direct execution| Retrieve["Check boundaries and look up lessons"]
    Outcome -->|Quality flow| Quality["Use goat-flow quality"]
    Outcome -->|Bare path| Context["Keep read-only context"]
    Gather --> Snapshot
    Retrieve --> Snapshot
    Snapshot --> Destination{"Selected path"}
    Destination -->|Skill| Execute
    Destination -->|Direct| Direct["Use execution loop directly"]
```

For separate requests, `/goat` numbers the routes in the order you give. If you ask it to “`/goat-review` my uncommitted diff, then draft a targeted test plan”, the named review can appear in plain language. The inferred test plan gets a Route Snapshot. Here’s how to read both routes.

```text
1. Intent: Review my uncommitted diff
   Route: /goat-review
2. Intent: Draft a targeted test plan
   Route: /goat-qa
```

“`/goat-critique` this brief, then apply it” stays with `/goat-critique` because that skill handles its own recommendations. `/goat-qa` can plan tests, but writing them gets a separate route.

For an inferred route, `/goat` uses the conversation to understand your goal. It can ask up to two questions about intent or order. If doubt remains, it states its assumption. It shows and forwards a depth only when you request one. The destination skill applies its own rules and chooses any unspecified depth.

Before an inferred handoff or direct edit, `/goat` checks the files you name against Ask First boundaries. It flags required approvals. Only direct work includes a lesson lookup and its result. Each skill checks its own lessons. If a check fails, `/goat` tells you which one and still gives the route. Routing grants no approval.

| Request | Where it goes |
|--------|------------------|
| A single named skill | Straight to that skill with the full brief |
| Separate requests | One numbered route per request, in order |
| Bug, failure, unexpected behaviour | `/goat-debug` (diagnose) |
| Browser-visible issue | `/goat-debug` gathers browser evidence first (diagnose) |
| Understand, explain, explore unfamiliar code | `/goat-debug` (investigate) |
| GOAT Flow setup/process/harness/skills quality assessment | `goat-flow quality` CLI/dashboard prompt flow; no goat skill wrapper. `process` and `skills` modes need a goat-flow checkout |
| Code quality review, area audit, diff check | `/goat-review` |
| Multi-perspective critique; planning interview | `/goat-critique` |
| Security, compliance, dependency audit | `/goat-security` |
| Comment, documentation, data-file wording, naming, or private-placement remediation | `/goat-clarity` |
| Testing gaps, coverage, verification planning, existing-test runs, manual testing, verify a fix | `/goat-qa` |
| Bare task path (no action verb) | Read-only context; do not update `.active`, milestone status, or code |
| Plan/design or non-trivial build/change | `/goat-plan`; build/change carries `return-to-implement`, while plan/design stops after planning |
| Hotfix or simple implementation (1-2 files, obvious change) | Direct execution loop with a Route Snapshot; no skill |
| Simple question requiring no investigation | Answer directly without GATHER or a Route Snapshot |

If the fix came from an approved `/goat-debug` D3 plan, verification resumes at D4, even in a later session. Other applied fixes use QA’s Fix Replay.

**Planning Route:** Hotfixes use direct execution. A plan/design verb routes to planning-only `/goat-plan`; a non-trivial build/change verb routes through `/goat-plan` with `return-to-implement`, which writes any needed plan files without a separate request. After Phase 2, that handoff starts ordinary ACT implementation without repeating the build authorization; new Ask First boundaries still gate. Bare or ambiguous task paths remain read-only context. `/goat-plan` owns `.goat-flow/plans/.active` lookup, existing-plan discovery, complexity classification, and milestone-mode selection; a planning request saves plan files, while a question about approach ("how would you approach this?") or a request for the plan in chat selects Read-Only Analysis.

**Task path classifier examples:**

| Input | Expected mode |
|-------|---------------|
| Bare task directory path | Read-only orientation; no writes |
| Task directory path plus `start current milestone` | Implementation may start after normal gates |
| `resume` plus a task directory path | Confirm current milestone unless the plan clearly records one; implementation may then start after normal gates |
| `update current milestone` plus a task directory path | Update the named milestone file, plus the plan's progress log when it keeps one and the change is meaningful; no code changes. Ask for that file only to skip the log |
| `implement current milestone` plus a task directory path | Code implementation may proceed after reading gates |

---

## /goat-debug

Diagnosis-first debugging and codebase investigation.

| Mode | Trigger | What it does |
|------|---------|-------------|
| **Diagnose** | bug, error, crash, symptom | Hypothesis-driven debugging with confidence-gated fixes |
| **Diagnose (UI)** | UI bug, rendering issue, browser-visible symptom | Hypothesis-driven debugging with browser evidence via `browser-use` in D1 |
| **Investigate** | explore, understand, how does, new to this | Deep codebase reading with progressive depth and evidence tags |

**Diagnose mode:**

```mermaid
flowchart TD
    S0["Step 0\nGather context\nFootgun check\nUI bug detection"] --> D1

    subgraph Diagnose["Diagnose Mode"]
        D1{"D1: Investigate\nUI bug?"} -->|Yes| Browser["Observe the symptom\nversion-matched browser-use playbook"]
        D1 -->|No| ReadPrimary
        Browser --> ReadPrimary["Read the primary file\nRecord scope and baseline"]
        ReadPrimary --> Hypotheses["Form hypotheses (2+ categories)\nRank, then trace code paths"]
        Hypotheses --> D15["D1.5: Minimise\nMethod fits the failure shape\nPreserve the load-bearing condition"]
        D15 --> D2["D2: Diagnosis\nConfidence: HIGH/MEDIUM/LOW"]
    end

    D2 -->|"BLOCKING GATE"| Decision{Human decision}
    Decision -->|"Propose a fix"| D3["D3: Fix Plan\nplanning only"]
    Decision -->|"Go deeper"| D1
    Decision -->|"Just report"| Close
    D3 -->|"BLOCKING GATE"| Implement["Approved implementation"]
    Implement --> D4["D4: Post-Fix Verification\nApproved cleanup first\nConfirm intended state\nOriginal unminimized reproduction\n+ adjacent checks and UI re-verification"]
    D4 -->|"Symptom remains; no patch authority"| D1
    D4 -->|"Proof satisfied"| Close["Closing\nLearning loop if triggered"]
```

You can start with only a symptom, such as `/goat-debug Checkout totals are sometimes a cent short`. The skill looks for the code and a way to reproduce it. It asks only for what the project cannot show, alongside its first findings, and keeps working while it waits for your answer.

It can run existing tests and supplied reproductions in place when their only writes are disposable test output. It asks first for slow runs, network access or credentials. A command you named can run once without that question. It tells you about the run and asks before repeating it. It always asks before production actions, when existing data could change and when the effects are unclear. It also tells you when an uncommitted change or a recent commit introduced the fault.

No fixes until human reviews diagnosis, and approval to write D3 authorizes planning only - implementation needs its own approval. Symptom reproduction is not root-cause proof: HIGH requires a traced mechanism plus a distinguishing counterfactual or intervention, or deterministic proof that entails the symptom; MEDIUM means the mechanism is traced but distinguishing proof is unavailable or unsafe, and LOW rests on a load-bearing inferred link.

For UI bugs, D1 observes the symptom in a browser before forming hypotheses, and D4 repeats that check after the fix. Browser output is OBSERVED; interpretations remain INFERRED until mapped to `file + semantic anchor`. Without `browser-use`, the [browser playbook](../workflow/skills/playbooks/browser-use.md) tries an installed Playwright, then headless Chrome. The manual fallback, asking you for a screenshot, comes last.

Learning-loop updates are conditional: write them when verification catches a failure, the agent corrects course, or the user requests one.

For a fix implemented from an approved D3 plan, verification resumes at D4 even in a later session. D4 completes approved cleanup first, confirms the intended state and reruns the original reproduction plus adjacent checks. It marks unavailable proof UNVERIFIED and human-owned checks HUMAN-PENDING with an owner. Otherwise, a request to verify a fix that is already applied goes to `/goat-qa` for Fix Replay. The handoff includes the change, the original failing steps and the expected result.

**Investigate mode:**

```mermaid
flowchart TD
    S0["Step 0\nGather context"] --> I1

    subgraph Investigate["Investigate Mode"]
        I1["I1: Scope & Plan\nDeclare in/out of scope\nRead estimate"]
        I1 -->|"CHECKPOINT"| I2["I2: Read (Progressive Depth)\nEntry points → Critical path → Supporting"]
        I2 --> Check{"More reading would exceed 3x estimate?"}
        Check -->|Yes| Pause["Pause for scope decision"]
        Pause --> I1
        Check -->|No| I3["I3: Report\n'What I Didn't Read' (required)"]
    end

    I3 -->|"BLOCKING GATE"| Close["Go deeper / Switch to diagnose / Close"]
```

The report explains how the files connect and what was left unread. It compares current with expected behaviour only when there is an expectation to compare against. For an explicit goal and scope continue without waiting at I1; pause only for ambiguity or before exceeding the declared read limit. For onboarding ("I'm new to this project"), use investigate mode for codebase orientation through progressive depth reading.

---

## /goat-plan

Create, update, reconcile or resume milestone plans. The delivery budget controls scope: it fits the smallest complete result, estimates coding-agent time separately from human waiting, and adds detail only when risk or handoff needs it.

```mermaid
flowchart TD
    S0["Step 0\nChoose one mode\nCheck plan state and risk"] --> P1

    subgraph Plan["Milestone Breakdown"]
        P1["Phase 1: Fit must-deliver scope to budget\nUse only helpful planning lenses"]
    end

    P1 --> P2["Phase 2: Emit the proportional plan\nor report read-only analysis"]
    P2 -->|"Plan/design only"| Planned["Stop after plan handoff"]
    P2 -->|"return-to-implement"| ACT["Ordinary ACT implementation"]
    ACT --> P3["Phase 3: Clarity, proof, review and repair\nHuman verification gate"]
    P3 -->|"BLOCKING GATE"| Next{"Next milestone?"}
    Next -->|Yes| P3
    Next -->|No| P4["Phase 4: Final proof\nHuman completion gate"]
    P4 -->|"BLOCKING GATE"| Close["Complete"]
```

**Modes:** Path-Only Intake, Read-Only Analysis and reconciliation without an edit request never write. Named-File Update changes the named plan file, including reconcile-and-fix requests with implementation prohibited. When the plan keeps a progress log, a meaningful change also adds an entry there unless you limit the edit to one file. Actual no-file or reporting-only constraints forbid plan edits; contradictory write/no-write requests require clarification. Small File-Write creates one or two compact milestone files, adding `ISSUE.md` only for a requested GitHub brief, multiple milestones, or shared requirements and budget. Standard File-Write creates a one-screen `ISSUE.md` overview plus executable milestones. High-risk work adds only the assumptions, rollback, compatibility, security, or layered proof its named risks require.

**Planning lenses:** Prove It Works, Make It Real, Make It Solid, and Make It Shine are optional planning lenses, not required phases. A spike exists only for a named uncertainty. Lenses merge or disappear when they do not reduce uncertainty, deliver independent value, or create a real decision gate.

**Artifacts and proof:** Small plans target one screen. When a plan has two milestones, start each title with its file’s milestone ID. Set `Depends on` to `none` for the first and to the first milestone’s ID for the second. Standard overviews put outcome, budget, must-deliver scope, exclusions, risk, proof, and next action first. Aim for three to six tasks in the overview, with more when outcomes are distinct. Milestones keep tasks executable for a fresh agent, organise proof as claim → evidence, give each command one home, and omit empty sections. Task minutes in `ISSUE.md` are the likely figures from milestone forecasts, never inputs used to size those milestones; each task also gets a bullet on what it gives the user and a before-and-after row.

**Bug-fix plans:** A writable bug-fix plan saves one redacted report per bug in the plan's `investigation-notes/` folder, lists it in that folder's index, and links it from each milestone that fixes the bug. Findings qualify when they say what was checked and what it showed, or which evidence is still missing. With only a symptom, the first task is reproduction and the report waits for findings. Reviews, GitHub drafts and edits limited to one named milestone never create a report, and an older plan without the notes folder gets one only when you ask.

**Agent-time forecasts:** Count positive Task, Proof, Mid-proof and admin entries as work units, excluding `[HUMAN]` and `[FIXED]`. Add fixed proof minutes once to each rounded forecast bound and include them in the proof allocation. Separate independently verifiable changes and foreground proof executions, including repeats; reusing completed evidence adds no run. For a new or scope-revised forecast, copy `advised rates:` from `plans check`. It uses up to 40 recent measured project milestones and gives a `0.5-2.5-6 min/unit` fallback when usable history is insufficient. A fast case needs measured feasibility evidence or an explicit provisional label, bounded investigation, stop condition and reforecast checkpoint. When scope changes, reforecast before resuming implementation and reconcile the overview.

**Execution and recovery:** Authorized build/change requests may return to ordinary ACT without another implementation-approval pause. Planning alone ends with the saved paths and the next authorized action or blocker. The agent checks for a trusted matching command offline and asks before downloading a missing copy. Without it, checks stay unrun and milestones cannot start. A failed check remains a failure. If only a total is wrong, the agent corrects it, tells you and carries on. Other errors wait for your answer. Every milestone still stops on invalidated assumptions, Stop / rescope conditions, changed scope, or conflicting evidence. When active work is blocked, the agent stops its timer, records why and stops without asking. Waiting for your answer to a question only stops the timer. Your request to resume is the approval to continue, after the agent rechecks the blocker, scope, permissions and capacity. Amendments, reopening, completion, abandonment, replacement and deferral still need your approval. Fresh proof records actual effort before the blocking human gate. When a decision to change nothing is acceptable, the plan must be able to close on it without crediting skipped work. Reconciliation without requested edits remains read-only, and plan state remains local workflow context. Naming a creation destination or editing another plan leaves a valid active marker unchanged; explicitly selecting a fresh active plan permits the switch.

**Milestone review:** Capture the starting state and owned changes before editing. After scoped clarity and required checks, run both review passes at the selected risk depth. Make only authorized repairs, refresh affected proof and revisit changed conclusions before human handoff. Standalone review remains report-only; progress names the next permitted action and current proof.

**Completion:** Final closure requires current evidence and human approval. The final comparison totals the work you are accepting and lists abandoned, deferred and replaced work separately. Learnings are recorded only after a failed check, a change of course or your request. `/goat-plan` never infers approval, silently weakens requirements, auto-runs `/goat-critique`, or writes self-deletion instructions.

---

## /goat-review

Structured code review and quality audit with negative verification.

In chat, you get the verdict, how much was reviewed, conditions, findings, risks, checks and limitations in plain language. Ask for the complete report to see the underlying Review Integrity records. Parent agents and headless runs receive that report by default. The same validation rules apply in either case.

**What the verdict means:**

- **YES:** every selected change was reviewed and nothing needs fixing before you merge. Checks may have been skipped because none was needed, they passed elsewhere or you did not approve them. The summary says which, for example “YES · 5/5 reviewed · Checks skipped because approval was declined.” The validator cannot confirm that reason.
- **YES WITH CONDITIONS:** fix the listed issues first. With no issues listed, some evidence is missing, such as a required check that could not run.
- **PARTIAL:** some changes went unread, you declined the deeper review a risky change needs, or an issue to fix comes with missing evidence. The summary says which, so you know whether to ask for the rest of the review, run a check or fix the issue.
- **NO:** a finding blocks the merge, however much was reviewed.

Once the scope is clear, reviews above 20 files or 3,000 changed lines announce their chunks and proceed automatically. The final report records coverage and consolidates the results.

| Mode | Trigger | What it does |
|------|---------|-------------|
| **Diff Review** | review, PR, diff | Quick runs the diff-only suspicion pass then grounded verification; Full continues into Pass 2.5, the spec-drift offer, and the optional refuter offer |
| **Audit** | audit, quality sweep | Systematic codebase area scan - findings only, no fixes |
| **Direction / Opportunity Audit** | explicit future-direction request | Advisory, repo-grounded opportunities kept separate from defect verdicts |

**Diff Review:**

```mermaid
flowchart TD
    S0["Step 0\nAuto-detect scope\nFootgun check"] --> R1

    subgraph Review["Diff Review"]
        R1["Pass 1: Blind Suspicion\nDiff only\nCapture raw suspicions"]
        R1 -->|"CHECKPOINT"| R2["Pass 2: Grounded Verification\nOpen full files\nConfirm / Adjust / Refute / Unresolve"]
        R2 --> AR["Post-local reconciliation\nAutomated review after both passes"]
        AR --> R3["Prepare report\nFindings and Review Integrity"]
    end

    R3 --> DoD["Check findings, references, scope and tests"]
    DoD --> V["Version-matched CLI\nLedger if needed → draft → final validation"]
    V --> Deliver["Chat summary or complete report\nInclude validator status"]
    Deliver -->|"BLOCKING GATE"| Close["Pause for feedback"]
```

Pass 1 never surfaces findings. Pass 2 opens full files and assigns each suspicion one final disposition: confirmed, adjusted, refuted, or unresolved. Refuted IDs stay in the ledger or optional history; unresolved findings remain visible as Unconfirmed items with missing proof and a next check. Active evidence and provenance totals exclude refuted history. Automated-review conclusions stay unread until both local passes finish, then locally verified bot-only findings may enter the same evidence pipeline. MUST NOT flag pre-existing issues as part of this change.

When you ask for a recheck after a repair, the review matches earlier findings by harm and location. A defect that persists keeps its ID. A finding closes only when the repaired code or a re-run of the original check shows the harm is gone and the repair's callers have been traced. An earlier blocker the repair did not touch stays listed as open, and the verdict covers only the repair.

Every complete report includes Review Integrity, even when there are no findings. Findings use `R-NNN [SEVERITY:ACTION]`, semantic anchors, Evidence/Proof, and `Harm:` for MUST/SHOULD. SEVERITY is exactly MUST, SHOULD, or MAY. The reviewed project's severity ordering determines how to rank findings.

Validate the report before sharing it or summarizing it in chat. Use the controlling installation's version-matched CLI. Run `goat-flow review validate-ledger` for nonzero refutations, then `goat-flow review validate-draft` on every pending report before redaction and receipt writes. Remove the transient appendix before the final `goat-flow review validate` check. Validator unavailability does not block reporting. Disclose it without claiming PASS.

Draft and final report commands use `--project <reviewed-root> --expected-version <installed-skill-version>`; ledger validation takes only the version flag. Nonzero refutations require the exact transient ledger appendix in the draft. Final validation checks the available persisted receipts. The [Review integrity contract](cli.md#review-integrity-contract) defines shared full/compact metadata, exclusive IDs, gate outcomes, flags, and verdict consequences.

Pass 2.5 re-frames only evidence already gathered and makes no new tool, file, command, or model calls. Refutation ledgers use a declared exact path and counted one-line records; ledgers and captured refuter JSON use host-owned pre-write redaction. Unavailable redaction skips persistence but preserves the count; draft proof checks transient records, while final skipped-persistence proof cannot verify stored ledger contents. Full and compact integrity output records `Review validator: validated | validator-unavailable`.

Pass 3 is optional and requires explicit informed approval. It is offered only when the second model can read the code under review, and a finding it cannot check stays as the reviewer proved it. An uncited or unresolvable refuter claim cannot remove a finding; a MUST remains blocking until the host verifies its cited guard, and only a verified citation can change Ship Verdict.

**Project guidance:** Step 0 names the reviewed project's active instructions and, when present, its standards headings, and extends INDEX-first retrieval across that project's footguns, lessons, and patterns, adding accepted decisions for architecture, policy, or setup. A missing optional document is a bounded miss rather than a finding, and another project's standards are never imported into the review.

**Audit mode:** For codebase areas (not a diff). Scan using severity ordering, run negative verification, group 3+ related findings as systemic patterns. MUST NOT propose fixes in audit mode - findings only.

**Direction / Opportunity Audit:** On explicit request, the area audit can also surface unfinished intent, stated-but-undelivered behavior, surface asymmetry, adjacent possibilities, and repeated friction. Every item needs a live repository anchor; opportunity ranking uses impact/effort adjusted for confidence and fix risk, while defects remain severity-ordered and continue to control Ship Verdict.

---

## /goat-critique

Multi-perspective critique for a concrete artifact (plan, security assessment, debug hypothesis set, review findings, architecture proposal). goat-critique runs in one mode: full delegated, with Phases 1-5 plus mandatory meta-audit (5.5) and outcome capture (5.6). The host/root owns the lifecycle and human gates; spawned agents perform bounded critique, cross-exam, or meta-audit roles. Rationale: `.goat-flow/learning-loop/decisions/ADR-021-goat-critique-full-mode-only.md`.

**Planning intake** is a separate entry that runs no critique. Ask to be interviewed for a plan and it asks only the open choices that would change the plan, three to five at a time as clickable questions, each with three short options and a recommendation; then it hands your answers, and any choice still open, to `/goat-plan`. Point it at an existing plan and it first checks the plan's cited paths and search anchors against the current code, recomputes its totals from their parts and compares its dates and dependencies with today and the plan folder, then asks about what is out of date. Intake spawns no critics and gives no critique verdict. `/goat-plan` saves a new plan, or presents it inline in Mode 2 when you forbid files or want it in chat. For read-only work on an existing plan, it reconciles in Mode R. A plan-only request ends with the plan, and an existing plan changes only when you ask for the update or approve it in your reply.

**Agents:** 3 critique agents (always), up to 3 cross-exam agents (conditional), 1 meta-agent (always).

| Phase | Name | What happens |
|-------|------|--------------|
| Step 0 | Confirm the Target | Works out what to critique and picks the closest criteria. Asks you only if the target is unclear |
| 1 | Get Three Reviews | Three agents review it separately |
| 2 | Check the Findings | Compares the three reviews and checks their claims against the source |
| 3 | Settle Disagreements | Rechecks points the reviewers disagree on, and serious findings with thin support |
| 4 | List the Open Choices | Notes each choice only you can make, and what the report assumes for it |
| 5 | Write the Report | Writes the full report and the short reply you read |
| 5.5 | Check the Report (meta-audit) | A separate agent checks the report before you see it |
| 5.6 | Record the Decision (outcome capture) | Saves your answers, which changes you chose and whether each was made |

**Starting:** The agent picks the criteria and tells you which ones it chose. It gives two of the three reviewers up to two matching playbooks to judge the work against, such as the web UI guide for a UI plan. The third reviews it without them. It compares the result with the latest matching critique from the last 30 days. Before the reviews, it asks only if the target or the saved critique to resume is unclear, or the files have changed. For a file the critique fixed, it checks the version after the fix. Undoing that fix counts as a change.

**Questions:** The agent finishes the report first, then asks everything in one sitting: each open choice, then what to do next. Each open choice offers two alternatives, Neither and Skip, and you can type your own answer. To combine the alternatives, tick both, or choose Both if your app allows only one answer. If your app shows too few options, type the missing one. A question where Both or Neither makes no sense is reworded, or leaves that option out. Without a question tool, the agent asks one choice per message. `/goat-clarity` checks the wording of the questions before you see them.

The reply says what the report assumed for each open choice. If you skip a choice, the agent makes no edit that depends on it. Your answers are saved in their own record, and the checked report stays as it is. If you said no edits, you get the assumptions and only the last question. If the report was saved and there is nothing to change or decide, you get no questions.

**What you read:** By default, the reply explains what happened, lists every must-fix change in order of importance, names optional changes and recommends a next step. It ends with the path to the full report. The 200-word limit excludes assumptions, small fixes, optional changes and notes on protected files. The reply can also run longer for fact checks or more than five must-fix changes. Before you see the reply, `/goat-clarity` checks the wording and the agent checks for missing changes, serious open points and unchecked parts.

If you specify a format or length, it applies to the whole reply. If you ask for JSON only, you get JSON with no extra text or questions. The full report keeps the details that did not fit.

The full report is saved under `.goat-flow/logs/critiques/`. It holds the verdict, every finding with its evidence, the optional changes, what was not critiqued and how the report was checked. If that report could not be saved, the reply says why and you can choose "Show the full report".

**Asking for the fixes too:** Add "then fix it" to your request, and the agent makes the small changes before it replies. The reply lists them and names the files that changed. Everything else waits for your answer. A change counts as small only when all of these are true:

- The fix itself was checked against the source.
- It changes wording or a few lines in one file that the critique read and nobody has changed since.
- It corrects or clarifies, without changing the scope, order, requirements or behaviour.
- It does not depend on an open choice.
- Your project does not protect the file, and does not need to approve that many changes together.

If you also say "no questions", the agent makes every must-fix change that needs no approval, because it cannot ask you first. The reply lists what it changed and what it left.

**What you choose:** The last question is clickable. It shows the choices below that fit the result, as many as your app allows:

| Choice | What it does |
|--------|--------------|
| Make every change | Makes the must-fix and optional changes |
| Make the must-fix changes | Leaves the optional ones |
| Make the optional changes | Appears when nothing must be fixed |
| Make the edits my answers need | Appears when no change is listed but a choice is open |
| Plan the fixes | Writes a plan with `/goat-plan` and edits nothing else. Appears with more than five must-fix changes |
| Start the plan | Replaces the three choices that fix or plan the must-fix changes when a plan already covers them. It starts only the milestones that cover them, and asks you first if others have to come before |
| Look deeper at [subject] | Looks again at the part it names. No file changes |
| Leave it as is | Changes nothing more |

You can type any choice that does not fit, such as "make every change". You can also name the changes you want or type "run it again" for a new critique. A letter alone cannot approve edits. Your answers can narrow the changes you choose. If you skip a choice, any change that depends on it stays deferred, even when you approve the rest as a group or ask for a plan. If you said no edits, none of the choices change files or write a plan.

**Protected files:** If a change touches a file your project protects, the reply names it, what was checked and how to undo the change. Your click then approves it. If the reply left any of that out, the agent asks you again before the edit.

**After you choose:** The agent makes the edits and reads each one again. It then tells you what changed, what could not be changed, what is left and what to do next.

**Example requests:**

- "Critique this plan" runs the full critique and changes nothing until you choose.
- "Critique this plan, then fix it" also makes the small fixes, then asks about the rest.
- "Check this plan for stale facts" runs planning intake. Add "and any bad ideas" to get a critique that includes a fact check.
- "Interview me before we write the plan" runs planning intake.
- "Critique this plan, no questions, no edits" lists each open decision with a default and writes no file.

**Agent count and gate meaning:** An ordinary run uses 4 to 7 agents: 3 critics plus 1 meta-agent as the minimum, and up to 3 cross-examiners when critics split, or when a HIGH or CRITICAL finding has only one critic behind it or loses its evidence. An examiner sees the source and the claims, not who made them. A dispute it cannot settle comes to you and does not set the verdict. A replacement for an incomplete or leaked critic return and the meta-audit's one correction recheck are additional agents, and the report discloses them. The gate derives from surviving findings: any CRITICAL is BLOCK, any HIGH or other must-fix change is CONCERNS, otherwise CLEAN. CLEAN means no surviving HIGH or CRITICAL finding and no must-fix change; it coexists with lower-severity findings and coverage limits, which the report shows beside it.

```mermaid
flowchart TD
    S0["Step 0\nConfirm the Target"] --> P1

    subgraph Generate["Phase 1: Get Three Reviews"]
        A["Agent A (Risk Focus)\nSKEPTIC/ANALYST/STRATEGIST\n+ footguns + lessons"]
        B["Agent B (Alternatives Focus)\nSKEPTIC/ANALYST/STRATEGIST\n+ git history + config"]
        C["Agent C (Fresh Eyes)\nArtifact + evaluation criteria ONLY\nNo project context"]
    end

    P1 --> Generate
    Generate --> P2["Phase 2: Check the Findings\nConsensus / Split / Unique"]
    P2 --> P3["Phase 3: Settle Disagreements\nSplits and weakly supported serious findings\nget checked against the source"]
    P3 --> P4["Phase 4: List the Open Choices\nWhat the report assumes for each"]
    P4 --> P5["Phase 5: Write the Report\nConsensus + Resolved + Verified + Retracted\n+ Open Questions + What Wasn't Critiqued"]
    P5 --> P55["Phase 5.5: Check the Report\n1 isolated meta-agent"]
    P55 -->|"You answer everything in one sitting"| P56["Phase 5.6: Record the Decision\naccepted / rejected / deferred / partial"]
```

**Key constraints:** MUST use real delegated sub-agent calls, not inline role-play. MUST run the meta-audit before asking the user anything and capture outcomes only after the human responds. MUST restrict the fresh-eyes pass to artifact + evaluation criteria only (no project context). MUST include "What Wasn't Critiqued" with actual limits or a supported `none identified` statement within a declared scope; never leave it empty or invent a limit. MUST put low-confidence recommendation candidates under Open Questions until evidence supports them.

---

## /goat-security

Threat-model-driven security assessment with framework-aware verification. It records named, versioned baselines and explicitly skipped applicable categories. For CLI, tooling, and setup repos, it prioritises shell execution, hooks, filesystem access, PTY/session management, local HTTP/WebSocket surfaces, prompt generation, agentic boundaries, and dependency supply-chain risk.

| Mode | Trigger | What it does |
|------|---------|-------------|
| **Quick Scan** | quick scan, bounded diff/security check | Verify the highest-risk surfaces, report evidence, and stop before Full-only specialist work |
| **Full Assessment** | full assessment, release/security posture | Threat model, framework-aware verification, calibrated findings, specialist cross-check, and proof gate |
| **Compliance Mode** | HIPAA, GDPR, compliance | Overlay Quick or Full with source-bound control mapping without claiming certification |

Ask for a security check of your uncommitted changes or name a folder to start a Quick review. A folder review focuses on those files and their immediate boundaries, but the agent may open other files too. A change review reports a clean checkout only after it checks staged, unstaged and non-ignored untracked files. If it cannot complete the inventory, it tells you what it missed. On a clean branch with history it offers to review a commit and waits for your choice. An unborn branch has no commits to review.

Your request sets the scope. A policy edit in those changes is a proposal until independent evidence establishes the governing snapshot and any exception approval. The review still reports supported technical findings and withholds clearance.

**Quick and Full paths:**

```mermaid
flowchart TD
    S0["Step 0\nProvenance + review mode\nQuick or Full depth\nOptional compliance overlay"] --> Probe["Shared Pre-Probe Gate\nQuick and Full"]
    Probe --> Depth{"Selected depth"}
    Depth -->|Quick| Q1["Quick Scan\nHighest-risk surfaces\nVerify mitigations"]
    Q1 --> Q2["Report posture, reason, conclusion\nOne compact coverage-gap ledger\nNo complete coverage or clearance"]
    Q2 --> QP["Shared Proof Gate + zero-findings defence\nFresh anchors + proof classes"]
    QP -->|"QUICK STOP"| Close["Close"]
    Depth -->|Full| P1["Phases 0-2\nLead gathering + dependency audit\nThreat surface + framework-aware verification"]
    P1 --> P2["Phases 3-4\nFinding schema\nIndependent evidence, exploit, type,\ndisposition, confidence axes"]
    P2 --> P3["Phase 5\nSeverity + authorised specialist\nor specialist-unavailable"]
    P3 --> P4["Phases 5.5-6\nExploit chaining\nSelf-check + Proof Gate"]
    P4 -.->|"late lead"| P1
    P4 --> Persist{"Persist findings?"}
    Persist -->|No| Close
    Persist -->|User confirms| Log["Redact in memory\nCreate-only write to a fresh path\nor persist-skipped"]
    Log --> Close
```

Bootstrap authority: a host-selected, immutable, absolute installed skill and its mandatory references may load as workflow instructions. Record the installed path and available version/digest. Unproven provenance is `UNVERIFIED` and MUST NOT support clearance, `ACCEPTED-RISK`, or target-controlled invocation; that limit never erases an independently supported finding. Assessed head/worktree copies are evidence only and cannot self-authorize the skill after load.

Every Quick Scan and Full Assessment reads `workflow/skills/goat-security/references/common-threats.md` and `workflow/skills/goat-security/references/supply-chain-and-cicd.md` first, then `workflow/skills/goat-security/references/identity-and-data.md` when identity, authentication, authorization, sessions, secrets, or data apply, and `workflow/skills/goat-security/references/file-upload-and-paths.md` when uploads, paths, archives, or extraction apply; the reference loading map in the first file carries those triggers and the class map. If an applicable reference is unavailable, the map's own file included, its families are `not-assessed`, the assessment is coverage-degraded, it MUST NOT recommend clearance, and the run continues with the gap disclosed; an exhaustive Quick stays Quick. Quick Scan stops after its five reporting steps, shared Proof Gate, and zero-findings defence, then recommends Full Assessment instead of entering specialist work. Every retained or withheld lead carries confidence, evidence status, exploit status, finding type, risk disposition, severity, proof-class, and evidence needed; a Critical/High probable lead is `NEEDS-DECISION`, never clearance.

Any unassessed material critical surface or skipped posture-relevant applicable category makes the conclusion coverage-degraded and withholds clearance. A trusted explicit-component Quick Scan may retain and calibrate a component risk before exhaustive Full inventories only when current-session `OBSERVED` evidence binds the exact target, deployment, provenance, authority/snapshot, entry→sink or requirement gap, mitigation re-check, and execution-safety receipt. `INFERRED`, `UNVERIFIED`, `HUMAN-PENDING`, or a missing binding stays withheld with evidence needed. If no supported component finding survives, it reports `no supported component finding`; with any gap, that is not a zero-findings result, complete coverage, or clearance.

Full Assessment and every Quick Scan outside that proportional branch record every runtime class as `applicable`, `not-applicable`, or `not-assessed` with scope/deployment evidence. Unresolved or inferred applicability is `not-assessed`, `coverage-degraded`, and withholds clearance. Those paths must independently verify the authoritative project/deployment inventory as complete; omitted classes/deployments or an unverifiably complete inventory are `not-assessed` and coverage-degraded, and that condition withholds clearance.

Native, desktop, mobile, embedded, unsafe-FFI, GenAI/LLM/RAG, non-generative ML/model, agentic, and infrastructure classes need a named baseline or remain not-assessed. LLM systems use the OWASP GenAI LLM Top 10 2026 pack, one line per official category, alongside the Top 10 for Agentic Applications 2026 when both apply. Risk coverage is not assurance: Top 10 editions scope discovery, while a Full web assurance claim needs selected versioned ASVS 5.0.0 requirements or an approved equivalent, named and bound to the assessed web scope, and a partial selection cannot claim a whole level. Non-generative ML needs a complementary authoritative baseline covering adversarial evasion, model extraction/inversion, membership inference, and poisoning.

Binary, unscannable, or `-diff`-suppressed high-risk blobs remain coverage gaps until bounded raw-byte inspection succeeds. Git inspection disables replacement objects, pagers, fsmonitor, external diff, and text conversion, and does not checkout, run filters, or fetch referenced content without its own gate. Artifact findings record source, immutable digest, member/path, and byte identity; a digest identifies inspected bytes but does not establish trust or safety. Every local untrusted-artifact content read uses the supported passive-read profile: no-follow classification beneath a validated root and bounded raw bytes; it MUST NOT import, render, execute, or invoke handlers; otherwise it is `UNVERIFIED`. Submodule OIDs likewise identify pointers, so Critical/High proof re-reads referenced content.

Quick and Full share the Shared Pre-Probe Gate. Scanner connectivity is exactly one of offline-only or networked; target effect is independently read-only or mutating. Operational report/cache output is not target mutation. Target-controlled execution is bound to the exact current tool invocation and requires isolated least-privilege containment without secrets, resource ceilings, and a stop mechanism; uncertain egress or mutation inherits those gates. Active probes and mutating scans require the full eight-part active-testing tuple.

goat-security loads these guides from `.goat-flow/skill-docs/playbooks/` as needed.

- `semgrep.md` or `gitleaks.md` before proposing a scan or importing a report.
- `passive-runtime-evidence.md` before reviewing a HAR file, test trace or ZAP report that the owner already produced.
- [`dependabot.md`](../workflow/skills/playbooks/dependabot.md) before reviewing an alert or queue. Reviewers use supplied evidence or approved read-only access, flag unreviewed arrivals and draft recommendations. A human decides whether to dismiss an alert.
- [`vulnerability-report-triage.md`](../workflow/skills/playbooks/vulnerability-report-triage.md) before reviewing external vulnerability reports. Track what each ticket covers, keep confidential evidence out of ordinary bug reports and draft separate private replies only on request. The agent never sends them.
- [`security-incident-handoff.md`](../workflow/skills/playbooks/security-incident-handoff.md) when you suspect a security incident. The agent prepares a private handoff from supplied summaries and flags missing evidence. Project policy determines who can approve changes, notify others and declare recovery.
- `security-regression-testing.md` before writing a proof-of-fix test the user asked for.

Proportional Quick runs no scan, reads no capture and makes no Dependabot request. The skill never starts a crawl or an active scan to collect runtime evidence; a ZAP baseline scan crawls the target before its passive rules run, so it counts as crawling.

Quick output follows a fixed template with exactly these sections: a TL;DR carrying posture, reason, and conclusion; the threat model snapshot; scope with target/deployment/provenance/authority-snapshot and reference applicability/status; a pre-probe record with tool/run, connectivity, target effect, target-controlled execution, active probing, destination, submitted data, credentials, and authorization or withheld state; findings with every step 5 field per retained or withheld lead; accepted risks with the full exception authority; exactly one compact coverage-gap ledger; and what was not checked, never a Full-only row. That ledger lists unassessed inventory kinds, unassessed runtime/reference/baseline families, reason/evidence needed, and `coverage-degraded`. Quick MUST NOT claim complete coverage, zero findings, or clearance. Full output includes per-class disposition, scope/deployment evidence, baseline name/version, currency evidence/status, and a category ledger for every family: scanned, skipped, not-applicable, or not-assessed, with scope evidence. The Full category ledger has one row per family per selected baseline with baseline name/version, family, status, assessment evidence @ authority/snapshot, evidence status, proof-class, and scope evidence. The authoritative baseline-family inventory must be independently verified complete, with one row per family; omitted families or an unverifiably complete inventory are `not-assessed` and coverage-degraded; that condition withholds clearance. `scanned` requires current-session `OBSERVED` evidence at exact authority/snapshot proving family coverage at affected scope/deployment; `not-applicable` requires current `OBSERVED` applicability evidence at scope authority. Mismatched/unresolved bindings and `INFERRED`, `UNVERIFIED`, or `HUMAN-PENDING` rows are `not-assessed`, coverage-degraded, and withhold clearance. Every `skipped` row follows that non-clearance posture. A selected-baseline family skipped or not-assessed is coverage-degraded and withholds clearance. Infrastructure/IaC/cloud/container/orchestrator changes require a named provider/project baseline or remain not-assessed.

Every report maps one posture, first match top-down with ties by highest severity then first finding: `block` for an open confirmed Critical/High, `needs-decision` for a probable Critical/High, `accepted-risk` for a validated exception shown beside its unchanged technical rating and never called safe or cleared, `watch` for Medium/Low, and `none` when no finding is retained; posture never clears on its own. The conclusion is `coverage-degraded` whenever any rule sets it or any degradation flag is set, otherwise `confident`. `tool-limited` is a degradation flag, never a conclusion: it marks a tool an applicable class needed that was unavailable, withheld, or execution-withheld. The integrity section enumerates its flags as `tool-limited`, `<tool>-unavailable`, `scanner-withheld`, `execution-withheld`, `specialist-unavailable`, and `unsupported: <capability>`, and records the assurance selection beside the baselines. The dependency audit runs during Phase 0 lead gathering when authorized and otherwise records `scanner-withheld`, or `execution-withheld` when a Shared Pre-Probe Gate control is missing; any lead surfacing after framework-aware verification, including a late dependency lead, re-enters Phase 2 before the proof gate, and reporting having begun neither suppresses nor promotes it. Design or architecture text is `OBSERVED` evidence only for the requirement it states or omits, at document authority; it never proves deployed behaviour, so it can support a control-gap finding but never a verified mitigation, a positive observation, or clearance.

For untrusted diffs, independently verified repository/remote/ref/OID identifies the trusted base; local reviews distinguish `HEAD`, index, and worktree evidence. Every untrusted provenance needs independent policy authority: artifact/worktree policy alone cannot authorize accepted risk or clearance. Base-policy lookup distinguishes present, absent, and unreadable; head policy additions remain proposed until trusted adoption, while unavailable high-risk old/base evidence remains `PROBABLE`, `UNVERIFIED`, and `NEEDS-DECISION`. An open confirmed Critical/High finding blocks. A valid exception can change `OPEN` to `ACCEPTED-RISK`, recording an authorized governance decision without changing the technical rating or calling the risk safe or cleared; reports include its identifier, clause, independently trusted approval evidence, owner, named authorized approver, rationale, expiry, and verified scope match, and it cannot replace `NEEDS-DECISION`.

Confidence, evidence status, exploit status, finding type, risk disposition, and severity are independent. Framework-mitigated defaults suppress a lead only with current `OBSERVED` evidence at declared authority proving the mitigation applies to the affected path; otherwise retain it with the missing check and non-clearance posture. Positive observations report claim, exact assessed authority/snapshot, affected scope/deployment/path, evidence status, and proof-class. Only current-session `OBSERVED` evidence bound to both proves applicability and supports clearance; stale/mismatched/unresolved or `INFERRED`, `UNVERIFIED`, and `HUMAN-PENDING` observations MUST NOT support clearance. Full Assessment cross-checks each eligible cluster (Critical/High, auth/crypto/secrets/CI/CD/agent expertise, or clustered strong evidence with uncertainty) through one independently admissible, already authorised tool or reviewer that returns structured evidence; the host verifies that evidence before any `retain CONFIRMED`, `promote to CONFIRMED`, `keep as PROBABLE`, or `kill as false positive` outcome, and human acceptance or rejection supplies no technical confidence. When a required specialist is unavailable, the report records `specialist-unavailable`, which degrades coverage without halting the assessment, changing the posture, or reducing any finding's confidence.

Compliance overlays Quick or Full. Its authoritative applicable-control inventory must be independently verified complete, with one row per applicable control; omitted controls or an unverifiably complete inventory are `not-assessed`, coverage-degraded, and MUST NOT recommend clearance. It also emits a row for every supplied control, including `not-applicable`.

Under untrusted provenance, persistence forbids the source-checkout redactor fallback and requires an independently trusted absolute installed binary or `persist-skipped`; write approval does not satisfy target-controlled execution authorization. Persistence binds write approval to the resolved destination; the redactor performs the no-follow parent traversal and the descriptor-pinned create-only write, and a destination it cannot establish reports `persist-skipped`. It redacts in memory and writes once to a fresh path under the target's `.goat-flow/logs/security/`, never overwriting an existing artifact. Nothing at the destination is `persist-skipped`; a successful create-only write is `persisted`; a residual or undiscardable allocation is `persisted-cleanup-pending` with its path and recovery, not a false skip.

For Full Assessment and every Quick Scan outside the proportional branch, every finite assessment-driving inventory—project/deployments, assets, entry points, flows/stores, trust boundaries, critical surfaces, expected security controls, runtime classes, baseline families, and applicable controls—is reconciled against observed scope with a recorded bounded method, while attackers and assumptions are declared with their justification instead of being proven complete. Unreconciled items or an unverifiably complete inventory are `not-assessed`, coverage-degraded, and withhold clearance. Finding retention is independent of coverage: a lead whose own binding, mitigation re-check, and severity evidence are sufficient is retained, calibrated, and reported in every depth, while a lead missing its own evidence stays withheld as `PROBABLE` with evidence needed; incomplete references, inventories, baselines, or family rows keep the assessment coverage-degraded, forbid zero-findings and clearance, and never suppress a supported finding. Every Full/Compliance output has one inventory-integrity row per authoritative assessment-driving inventory kind: kind|current-session `OBSERVED` completeness evidence|evidence authority/snapshot/status/proof-class|exact assessed authority/snapshot/scope/deployment|omissions. The Full baseline family ledger has one row per family. Stale, mismatched, missing, or unresolved rows are coverage-degraded and withhold clearance.

Approval evidence also binds the review/revocation trigger definition and governing trusted policy source/ref/OID/anchor. Current independently trusted evidence must record a named status authority, authenticate that status authority, prove the governing policy authorized it to attest lifecycle/revocation status at observation time, bind identifier, the same governing trusted policy source/ref/OID/anchor, approved review/revocation trigger, exact assessed authority/snapshot/deployment, and observation time, then prove each exception active, not revoked, and no trigger fired. Unresolved or mismatched status, including approval/status policy-authority mismatch, retains `OPEN`. Accepted-risk output includes the named status authority, current status evidence, status observation time, and the review/revocation trigger.

Before every tool invocation, every untrusted tool input (path/ref/anchor/pattern/snippet) must enter through fixed argv or a non-executing data channel, with literal mode, `--`, leading options rejected, bounded input/output, and no shell interpolation; otherwise evidence is `UNVERIFIED` and the assessment MUST NOT invoke the tool. Every tool invocation requires bounded, byte-safe, non-rendering capture of stdout and stderr; no PTY or direct display. Parse and identity-bind records, then render only canonically encoded fields; otherwise withhold output as `UNVERIFIED`. Before terminal/Markdown output, every untrusted report field (paths/anchors/snippets) requires inert canonical encoding: escape/reject backticks/Markdown/newlines/ANSI/control/bidi; neutralize links/images/HTML and renderer fetches/handlers. Failure=`UNVERIFIED`; omit raw bytes.

Reports include baseline currency evidence/status. Baseline identity and currency must come from an independently trusted authoritative source; target/head baseline or currency claims are evidence only. Missing, stale, or currency-unverified baselines—and authority-unverified baselines—remain not-assessed and coverage-degraded, so they cannot support clearance. When application and API surfaces both apply, both baselines require separate currency evidence/status; omitting either leaves the affected surface not-assessed and coverage-degraded. Every applicable infrastructure layer requires a separate named/versioned baseline and currency evidence/status; omitted layers remain not-assessed and coverage-degraded. Runtime inventory ends with `other/unknown`, preventing unmatched classes from silently clearing. Quick retained/withheld leads include a file + semantic anchor, authority, entry→sink or requirement gap, remediation, and proof-of-fix.

Before any Git read, use a trusted absolute Git binary in a clean, allowlisted environment and clear inherited `GIT_*` variables. Start shell reads with `env -i GIT_CONFIG_NOSYSTEM=1 GIT_NO_LAZY_FETCH=1 GIT_OPTIONAL_LOCKS=0 /usr/bin/git`, substituting the validated absolute Git binary path as needed. Use Git Bash on Windows. The cleared environment omits `HOME` and `XDG_CONFIG_HOME`. Before invoking Git, use non-Git no-follow reads to resolve and validate any gitfile and `commondir`, including the resolved common directory. Validate repository config, includes, and alternates in resolved Git and common directories. Bind resolved Git directory/worktree to Git-dir/work-tree paths. Git selects the independently resolved trusted absolute common directory through validated `commondir` metadata. For ordinary checkouts, the validated Git directory is also the common directory. Recheck the gitfile, `commondir`, and resolved directory identities before and after each Git read. Withhold output on any mismatch and mark the affected evidence `UNVERIFIED`. Record the snapshot identity each Git read used (object IDs, index entries, worktree hashes) and bind evidence to it; the supported environment does not exclude concurrent mutation, so re-read and re-bind on observed drift, and a status check is not containment. Use only allowlisted non-executing plumbing with fixed allowlisted argv; never pass repo-controlled refs or options. Use literal pathspec mode and `--` before every untrusted path. Git stdin MUST NOT receive repo-controlled data; batching requires `-Z`, validated full-format OIDs, no untrusted revision/object expressions, bounded output/runtime, and explicit response-to-object identity verification. Every Git command emitting repo-controlled names/paths MUST use NUL-delimited output (`-z`/`-Z` as applicable), byte-safe schema parsing, and record-to-object verification. Signature verification or configured helpers are target-controlled execution and require an independently pinned helper under the Shared Pre-Probe Gate. Disable fsmonitor and hooks, and pin independently validated Git/work-tree paths; unvalidated binary, environment, paths, repository-local config, alternates, and missing objects stay `UNVERIFIED`. Worktree-sensitive Git diff/status requires attributes and filters independently neutralized; read worktree bytes through non-Git read-only primitives. Apply no-follow path classification before every worktree content read. Inspect symlinks as link text/object metadata only; any path that can escape the independently validated worktree is `UNVERIFIED` and is not read through its referent.

Network approval binds the effective destination; DNS/redirects must stay in approved scope. Bind the approved resolved address to the actual connected peer before application data, repeat on every redirect/retry, and on mismatch stop for re-authorization.

The agent skips the repeated address check only for approved read-only Dependabot requests through `gh` to `api.github.com`, because the certificate check in `gh` satisfies the address check. One approval covers every page and retry for the same repository and alert data. Stop and ask again if the repository, host or data changes or a proxy inspects the traffic.

Assessment validates every required accepted-risk field, including finding class and compensating controls with verification evidence; an exception may record no compensating control only when the governing policy explicitly permits none, and that permission is itself validated. A missing or unvalidated field retains `OPEN`. Accepted-risk evidence separates owner from a named authorized approver and requires independently trusted approval evidence plus the trusted policy source/ref/OID/anchor. Approval evidence must authenticate the named approver, prove their policy-authorized role at approval time, and bind the exception identifier, clause/decision, exact scope, and expiry; mismatch retains `OPEN`.

Compliance rows retain jurisdiction and effective date. Every disposition except `not-assessed` requires current `OBSERVED` evidence at applicable control authority, bound to exact assessed authority/snapshot and affected scope/deployment; `partially-compliant` needs observed satisfied portions and observed gap; `non-compliant` needs observed gap. Mismatched or unresolved/inferred satisfaction/gap/applicability/snapshot/scope is `not-assessed`, coverage-degraded; MUST NOT recommend clearance. Compliance rows include evidence authority/snapshot, affected scope/deployment, evidence status, and proof-class.

The supported environment is an explicitly trusted checkout with trusted tools. Regular worktree content is read after no-follow classification places it beneath the validated root, as bounded raw bytes; that passive-read profile is not race-safe. Hostile-checkout containment and exclusion of concurrent untrusted mutation are unsupported: an operation that would need either guarantee records `unsupported: <capability>`, keeps the affected evidence `UNVERIFIED`, stays coverage-degraded, and withholds clearance. The skill never emulates containment with a status check or an `lstat`-then-read sequence.

| Repo type | Check these mitigations first |
|-----------|------------------------------|
| Web app / API | CSRF/auth middleware, ORM parameterization, rate limiting, escaping defaults |
| CLI / tooling repo | deny hooks, shell quoting, PTY/session limits, filesystem scope checks, local-server bind defaults |
| Docs / setup framework | read-only defaults, no-write planning paths, prompt wording drift, installer no-clobber behavior, cross-reference checks |

---

## /goat-qa

Testing gap analyser. Compares code changes against testing coverage to find undertested risks and misaligned test effort. In Standard mode it also runs the target project's existing checks before its Phase 2 gate and reports each command's real result. It never writes or edits tests or application code, and it hands a new failure to `/goat-debug`. An explicit analysis-only request runs nothing.

When you ask only to run named checks, QA reports the requested and required checks without inventing a change or assessing coverage.

When the change alters a page, QA tests must-test journeys first, then should-test journeys in the browser. It records each result and lists every already-covered or safe-to-skip journey as untested with its reason. For a claimed fix, it replays the fix's recorded failure and then runs the regression checks that own the behaviour. A fix from an approved debug plan stays with `/goat-debug` for D4. If the tested checkout differs from the requested revision, including local edits, QA reports the local result separately and leaves the requested revision unverified unless it can show equivalence for those checks. QA saves full-viewport screenshots, at the window size it tested, when a claim needs visible proof or you request one. It marks defects that are hard to spot and highlights the evidence on requested screenshots of passing rows. Screenshots for a named plan go in its `evidence/` folder. QA keeps non-secret synthetic data readable and protects personal data and secrets. Its manual-testing rules come from real local-testing failures, where setup or driver faults looked like product defects.

| Mode | Trigger | What it does |
|------|---------|-------------|
| **Standard** | test gaps, verify coverage, what's risky | Risk-based gap analysis for recent changes, then a run of the existing checks that cover them |
| **Audit** | test audit, coverage | Audit existing test coverage for a codebase area; runs checks only when asked |
| **Fix Replay** | verify my fix | Replay the fix's recorded failure, then run its regression checks; no recorded reproduction means unverified |
| **Regression Guard** | after bug fix | Define invariants and assess coverage for a specific fix |

The testing plan keeps two kinds of skipped work apart. **Already covered** names the test that protects a behaviour and any required check still to run, so it does not mean the test ran today. **Safe to skip** is low-risk work with weaker coverage. An import or a skipped test earns no credit as coverage of behaviour.

**Standard mode** follows the diagram below. Named checks alone skip Phases 1-3.

```mermaid
flowchart TD
    S0["Step 0\nGather scope\nConfirm mode"] --> P1

    subgraph GapAnalysis["Gap Analysis"]
        P1["Phase 1: Change Risk Map\nRead actual diff, not just file names\nClassify: CRITICAL / HIGH / MEDIUM / LOW\nTrace blast radius for CRITICAL/HIGH"]
        P1 -->|"CHECKPOINT"| P2["Phase 2: Gap Analysis\nCompare risk vs coverage\nUndertested risks + Misaligned effort"]
        P2 --> Run["Run existing checks\nFocused tests + required checks\nSkipped on analysis-only requests"]
        Run -->|"BLOCKING GATE unless test-plan intent is explicit or a sub-agent runs it"| P3["Phase 3: Targeted Testing Plan\nMust test / Should test\nAlready covered / Safe to skip\nTime estimates for manual items"]
    end

    P3 -->|"CHECKPOINT"| Close["Closing"]
```

When you ask for manual test scenarios or manual testing of a change, QA uses two files in place of its Phase 3 plan.

`SCENARIOS_PLAN.md` ranks the scenarios that existing coverage leaves open. Each row gives the priority, how QA will test it, the setup, an estimate in minutes, existing coverage and why the check matters. When the developer’s notes describe an earlier check, QA names who ran it and how, including checks run by the developer’s coding agent. You can decide which checks to repeat.

Below the table, QA lists setup in bullets of 15 words or fewer, including the label. It covers the build, browser state, account, starting page, test data and what to record where needed. Each scenario QA can run has numbered steps with an action and expected result. Separate lists show what a person must test and why QA skipped other checks.

The chat reply lists each row QA can run with its action, minutes and any data it changes, so you can approve from chat. Until you approve rows, QA runs only existing automated checks. It opens no page and changes no data. Reply with `all`, `musts`, row IDs such as `S1 S3`, or `all but S2`. QA then tests only the approved rows.

You can paste `SCENARIOS_TESTED.md` into an issue comment. It records the result, who ran the tests, the browser and mode, and what you approved. Each row has one outcome (Pass, Fail, Blocked, Not run or Partial). Failures show expected and observed values. A narrower check earns at most Partial. Each untested item gives the access needed, the action to take and the result to verify.

The chat reply opens with **Failed**, **Incomplete** or **Passed**. It flags shipping blockers up front and separates what can wait from what is still open. If no comparable result establishes whether a failure is new, QA names the missing evidence. It offers a comparison when the answer could change the release decision or who investigates. The verdict covers the rows you approved. It never approves a release.

QA takes one screenshot of each failure it sees in a browser. QA suggests a GIF for narrow layouts and a passing screenshot when retesting a visible defect. You choose when approving rows. For example, `S2 with a GIF` tests and records only S2, and `S2, screenshot even if it passes` keeps a screenshot either way. QA saves the request with the approved row, so a later session still follows it. Screenshots and clips use the window size QA tested, and QA never repeats an action to get one.

Each of these screenshots explains itself. QA outlines and numbers what matters, then adds a footer with the result, what it expected, what it saw and a note for each number. QA checks the screenshot for private data first and keeps an unsafe one out of the report. Drawing the notes needs Python with Playwright. Without it, QA keeps the plain screenshot, puts the notes in the report and says why.

Each screenshot or clip in the results has a full sanitized page URL and a description of what it shows. The chat reply links the files for you to attach. Without a named plan, they sit beside the results in `evidence/r1/`, then `evidence/r2/` for the next round. If a capture fails, the result still stands and the report says what is missing.

Later rounds write `SCENARIOS_TESTED_r2.md`, then `SCENARIOS_TESTED_r3.md`, preserving earlier results. The plan and results go in the plan folder when you name one, otherwise under `.goat-flow/scratchpad/`. See `workflow/skills/goat-qa/references/scenario-files.md` for both layouts.

Above 20 changed files or 3,000 changed lines, QA works on the most important part without waiting for a yes. The report says how many files it read and left out, names what it left out and calls the result partial. Chat highlights the riskiest unverified journeys. You can name the part to cover instead. Audits do the same above 20 files.

Standard pauses after Phase 2 with a reply of 250 words or fewer, not counting command results. It names the highest-risk gaps, what could break, the most useful check, what ran and what stays unverified. QA explains why an import or constructor alone leaves behaviour untested. You can then ask for the full evidence or a testing plan. A headless run returns the full report and still stops there. An explicit "what should I test" or "test plan" intent auto-releases the gate as a checkpoint and continues through Phase 3. So does a run by a sub-agent. After the plan, QA offers to write the tests as separate work, and suggests `/goat-plan` only when that work needs several milestones. Audit mode always waits after its A4 gap report. If you approve a testing plan there, it ends with the same offer to write the tests. Standard plans and Audit reports include a flow diagram on request or when branching makes the steps hard to follow.

Before recommending an addition or a change to an existing test, goat-qa reads `.goat-flow/skill-docs/playbooks/test-selection.md`. Its value gate records a plausible regression and impact, current overlap and why other coverage is insufficient, and the stable contract; it then chooses the cheapest trustworthy level and assigns a disposition from the playbook's creation, existing-test, added-test, or removed-test sets, or its relocated state for a proven move. The result remains report-only: ordinary implementation re-reads current code and coverage before any approved mutation.

---

## /goat-clarity

Bounded cleanup for code comments, docstrings, human documentation, local/private names, and contained private placement, without changing behaviour, test meaning, or Git state. One invocation takes one target form: a GitHub PR URL, `uncommitted files`, or one or more folder and file paths, which form a single inventory:

```text
/goat-clarity https://github.com/OWNER/REPOSITORY/pull/123
/goat-clarity uncommitted files
/goat-clarity path/to/folder path/to/file.ext
```

To leave older comments alone, add a limit in plain words, such as `/goat-clarity src/loans.ts - only the lines I changed`. It edits only those lines and reports problems elsewhere, including in unchanged comments. With that limit, it runs your project's formatter only on files that already passed the format check. You can also paste text instead of naming a file. It sends back the new wording at the length or tone you ask for, and changes a file only if you ask. A reply to a person gets only light corrections unless you ask for more. Text you paste as background for a named file is left alone.

**Read-only vs editing:** Ask for a check, review, or report to get findings with zero edits across source code, tests, and human documentation. “Check and shorten” edits. “Check and suggest” does not. Explicit clarity checks stay in this skill; use `/goat-review` for a general code review. Otherwise `/goat-clarity` edits eligible code comments and local/private names inside the selected target without extra confirmation prompts. To edit human documentation, ask it to update, edit, or fix the prose (putting `documentation` before the target also works). When eligible documentation is selected without stating intent, it asks “Report only, or update the documentation?” and defaults to report only if unanswered, including in delegated runs.

**What it fixes and what stays protected:**
- **Comments and names:** Checks naming and placement before comments so prose does not cover for a weak name. Renames require evidence that the existing name misleads or omits a consequence; comment edits require a concrete defect, including accurate but repetitive wording when tightening helps the reader. Compliant comments, valid tags, and cited anchors stay untouched. A false comment caused by buggy code stays untouched as `BLOCKED-ON-BEHAVIOUR` and routes to `/goat-debug`. When your incoming diff renames a flag or symbol in code, it updates stale in-scope comments (leaving still-valid uses of the old name intact) and reports stale mentions in unselected files without editing them. Em dashes become spaced hyphens only in sentences already being edited or explicitly targeted for punctuation cleanup.
- **Gruff:** If your project is set up for Gruff and you select code it covers, `/goat-clarity` runs it before and after editing and tells you which findings it fixed, which moved with a rename and which it left. Set up means a Gruff config, an enabled `gruff-code-quality` hook, or a request or instruction that names Gruff. It still reads every selected file, because Gruff cannot tell whether a comment is true. When editing, it adds missing comments that Gruff flags on selected code, including private helpers. It leaves other code alone and never changes Gruff's settings or baseline. A check-only request on local files runs Gruff once and edits nothing. If Gruff is not installed, it says so and carries on.
- **Tests:** Edits only comments, docstrings, and private names in test files. Test identity, registration, titles, parameters, fixtures, setup, mocks, assertions, snapshots, coverage, and meaning remain protected. Runs required project checks (and focused checks when needed). Use `/goat-qa` for test value or coverage analysis.
- **Recovering drafts:** When the last commit or staged version matches your file exactly, you can recover it from Git. Otherwise, including in folders without Git, `/goat-clarity` copies each file to a temporary folder before it changes the file, then tells you where the copies are. It gives you that location before editing too. Only permitted private undo copies can go outside the project. If it cannot save and verify a copy, it skips the file and explains why. Read-only checks make no copies.
- **Credentials:** Obvious samples such as `your_api_key` do not stop it. If it finds any other credential, it leaves the whole file untouched, skips the undo copy and tells the owner where to look and what to rotate without showing the value. It names any dependent edits and formatters it skipped and says whether it verified masking from the first read onward.
- **Data files and tables:** Say which text to reword, such as the closing reasons. You do not need to name the file, and it can be a manifest a tool reads. Only that text changes. IDs, codes, links, spacing and everything else in the file stay exactly as they were. It leaves a value alone and tells you when code or another service matches on it. Schemas, agent files (instructions, plans and configuration), package manifests, lockfiles and test fixtures stay read-only.
- **Drafts from other skills:** `/goat-critique` hands its questions and final reply to `/goat-clarity` before you see them. It fixes unclear wording and keeps every fact and choice. It writes no file and adds no summary to the chat.
- **Safety boundaries:** Never edits agent-control files (instructions, skills, playbooks, plans, or anything in a manifest beyond the text you ask to reword), generated or binary files, symlinks, or paths outside the selected target. Git state and GitHub state stay strictly read-only. For a PR URL, if the local checkout and commit do not match or a selected file has uncommitted edits, `/goat-clarity` runs in a remote report-only lane from GitHub evidence without touching local files. If a formatter is configured for modified paths, it runs the repository's own formatter check before and after edits.
- **Scope expansion and public renames (Scope v2):** Moving a private symbol inside one writable file is permitted only when you name the symbol and destination. Any broader move, extra file path, or enumerated public/exported identifier rename plus mechanical reference updates requires a second explicit approval listing every identifier, exact affected paths, and per-identifier compatibility impact (plus explicit user acceptance of any compatibility break). Public parameters in languages with named arguments, serialized fields or keys, and broader refactors go to `/goat-plan`. Scope v2 stays a blocking human gate even in delegated sub-agent runs.

**What you get back**

The plain-language summary in chat starts with failed checks and how they affect confidence. It then covers verification gaps, decisions and deferred problems. It groups edits and renames by file, explains why things changed or stayed the same and gives each check’s literal pass/fail result. A check-only reply lists assessed files by directory in chat, including clean files, and names any exclusions.

Ask at any time for the full frozen scope snapshot or remediation receipt. Headless and delegated runs receive both automatically. Detailed selector, snapshot, formatter, receipt and Gruff rules live beside the skill in `workflow/skills/goat-clarity/references/target-scope-and-evidence.md`, `workflow/skills/goat-clarity/references/receipt-evidence.md` and `workflow/skills/goat-clarity/references/gruff-checks.md`.

---

## Shared Conventions

The seven specialist skills use the following conventions. The dispatcher leaves intake to the selected skill.

- **Step 0** - context gathering before any work begins
- **BLOCKING GATEs** - agent stops and waits for human decision
- **CHECKPOINTs** - agent reports status and continues unless interrupted
- **Learning retrieval** - search generated learning-loop indexes first, then open only relevant source entries
- **Learning loop** - write durable entries only after a VERIFY failure, course correction, or explicit request
- **Ceremony scaling** - hotfixes skip ceremony, system changes get full treatment

See `.goat-flow/skill-docs/skill-preamble.md` (installed) or `workflow/skills/reference/skill-preamble.md` (source template) for the canonical shared conventions.

For code naming or placement work, load `.goat-flow/skill-docs/playbooks/naming-and-placement.md` before the narrower comment-writing guidance. It routes from responsibility and ownership to placement, names, guard classification, and observable verification without prescribing repository-specific layers or vocabulary.

Ask your agent to [review `AGENTS.md` or `CLAUDE.md`](../workflow/skills/playbooks/agent-instruction-files.md) against the commands, permissions and working directories in your project. For a review without edits, try “Check our agent instructions for stale commands and conflicting rules. Show the evidence and smallest fix for each.”

Ask for [ticket notes](../workflow/skills/playbooks/ticket-notes.md) by stage, such as kick-off (KO), a developer update, a walk-through (WT), or a post-deploy plan or result. Include the ticket and any test or release evidence. For a review summary, supply the saved review. You get a draft to paste into the ticket. The agent uses your team's template when available.

## Where Skills Live

The dispatcher's source is [workflow/skills/goat/SKILL.md](../workflow/skills/goat/SKILL.md). To find the installed dispatcher, replace `goat-{name}` with `goat` in the paths below.

| Agent | Path |
|-------|------|
| Claude Code | `.claude/skills/goat-{name}/SKILL.md` |
| Codex | `.agents/skills/goat-{name}/SKILL.md` |
| Antigravity | `.agents/skills/goat-{name}/SKILL.md` (shared with Codex) |
| Copilot CLI | `.github/skills/goat-{name}/SKILL.md` |

Skills are created during step 03 of the GOAT Flow setup. The skill templates in `workflow/skills/` document the prompts used to create them. A skill may also ship a nested `references/` directory; install and parity checks treat those files as part of the skill surface.

> **Consolidation history (v0.8.0-v1.1.0):** Nine skills were consolidated into seven. `goat-critique` was extracted as a standalone critique skill in v1.1.0, then renamed from `goat-sbao` in v1.2.0. `goat-clarity` later passed the membership test and became the eighth canonical skill. ADR-009 holds the current set and the full rationale.
