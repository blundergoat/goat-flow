---
name: goat
description: "Use when you describe an outcome and need the right goat-* workflow chosen for you."
goat-flow-skill-version: "1.22.0"
---
# /goat

## Shared Conventions

Read `.goat-flow/skill-docs/skill-preamble.md` for shared conventions.

## Boundary Commands

- **NEVER:** Investigate implementation or make changes before routing.
- **ALWAYS:** Follow the Route Map for inferred requests.
- **DEFER TO:** Routed skills, direct execution for simple changes, or direct answers.

| Excuse | Reality |
|--------|---------|
| "The user said 'just fix it'" | Use the Hotfix route for an obvious change. Route unexplained failures to /goat-debug. |

## How It Works

0. **EXPLICIT PASS-THROUGH** - give the named skill its brief. Skip UNDERSTAND and GATHER. Keep permitted follow-ups together, including applying a critique. Route others separately. QA never writes tests.
1. **UNDERSTAND** - classify each request. Clarify order if needed.
   - For one fact requiring no investigation, read only the necessary source or reference. Answer directly. Skip GATHER and the Route Snapshot.
   - Bare paths and the quality flow go straight to the map without a snapshot.
2. **GATHER** - check files named in the request against Ask First boundaries.
   - Routed skills own lesson lookups. Only for direct work, run the preamble’s INDEX-first lookup before routing and report its result.
   - If either check fails, say which failed and route anyway. Never imply approval.
3. **ROUTE** - for a lone named skill, skip the snapshot and confirm briefly. Number separate requests in order, including named skills. For inferred skills and direct work, show this snapshot.

```
Intent: <what the user wants>
Route: <skill or direct action>
```

Show and forward depth only when requested. Otherwise let the skill choose silently. Mention approval only when required. Omit rationale, placeholders and phase codes.

## Route Map

For verification of a fix implemented from an approved D3 plan, resume `/goat-debug` D4 even in a later session. Otherwise use the table.

| Intent | Route |
|--------|-------|
| Bug, failure, unexpected behaviour | `/goat-debug` |
| Browser-visible issue | `/goat-debug` gathers browser evidence first (Diagnose mode) |
| Understand, explain, explore unfamiliar code | `/goat-debug` (Investigate mode) |
| GOAT Flow setup/process/harness/skills quality assessment | `goat-flow quality` CLI/dashboard prompt flow (no goat skill wrapper). `process` and `skills` modes need a goat-flow checkout |
| Code quality review, area audit, diff check | `/goat-review` |
| Multi-perspective critique; planning interview | `/goat-critique` |
| Security, compliance, dependency audit | `/goat-security` |
| Comment, documentation, data-file wording, naming, or private-placement remediation | `/goat-clarity` |
| Testing gaps, coverage, verification planning, existing-test runs, manual testing, verify a fix | `/goat-qa` |
| Bare task path (no action verb) | Bare or ambiguous task paths are read-only context. Do not update `.active`, milestone status, or code from a path alone |
| Plan/design or non-trivial build/change | `/goat-plan`; build/change carries `return-to-implement`, plan/design stops after planning |
| Hotfix or simple implementation (1-2 files, obvious change) | No skill; use execution loop directly |
| Simple question | Answer directly |

## Constraints

- Respect explicit skill invocations without reclassification.
- MUST NOT investigate implementation or make changes before routing
- Understand intent conversationally. Avoid keyword lookup. Ask at most two questions, then route with stated assumption if still ambiguous.
- Emit a Route Snapshot before handing off to an inferred skill or starting direct work.
- MUST split multi-intent requests into numbered intents and route each
- Pass the complete brief and preserve context. `return-to-implement` preserves build authorization, but Ask First boundaries still gate.
