---
category: dashboard
last_reviewed: 2026-12-12
---

## Footgun: Tailwind utility class names collide with custom component classes

**Status:** active | **Created:** 2026-04-26 | **Evidence:** ACTUAL_MEASURED

**Prevention:**
1. Never give a custom component class a bare Tailwind utility name (`ring`, `shadow`, `blur`, `inset`, `container`, `table`, `hidden`, `visible`, `fixed`, `absolute`, `relative`, `block`, `flex`, `grid`, `border`, `outline`, `accent`, `columns`). Prefix it, as in `gf-ring` or `ring-chart`.
2. When an element shows a hairline, shadow, or outline its CSS never declares, inspect computed styles for a Tailwind rule on the same class name. The property to override may not be the one you expect.

**Symptoms:** A custom rule looks correct in source, but the rendered element carries a `box-shadow`, `border`, or `outline` it never declares, and `border: none` or `box-shadow: none` does not remove it.

**Why it happens:** Tailwind generates utilities from common property names, so a custom class with the same name inherits those declarations at equal or higher specificity. The collision is invisible in source because the generated CSS lives in a separate output.

**Evidence:** The donut chart used `class="ring"`; Tailwind v4's `.ring` utility added a 1px `box-shadow` hairline that `border: none` could not clear. The class was renamed to `ring-chart` in `src/dashboard/styles.css` (search: `ring-chart`) and in the markup.

---

## Footgun: Dashboard reader decoders can erase score-critical API fields

**Status:** active | **Created:** 2026-05-01 | **Evidence:** ACTUAL_MEASURED

**Prevention:** When a view branches or scores on an API field, confirm the matching `readDashboardReport` helper preserves it. Pair every backend scoring change with a browser-reader regression for discriminants such as `type`, `status`, `concern`, and `id`, and compare the built `dist/` dashboard against `/api/audit` output, because source-only tests miss packaged reader drift.

**Symptoms:** Concern scores, metric notes, or pass/fail labels disagree with `/api/audit`. The payload is right; the decoded browser object has lost the discriminant the view needs.

**Why it happens:** Views score the decoded browser model, not the raw JSON. A reader that drops one field collapses a `metric` check into an ordinary failure without failing anything.

**Evidence:** `src/dashboard/dashboard-readers.ts` (search: `function readAuditCheck`) decodes checks; `src/dashboard/views/home.html` (search: `setupBlocked()`) gates on the result; `src/cli/server/types.ts` (search: `type?: HarnessCheckType`) records the wire contract; `test/unit/dashboard-readers.test.ts` (search: `preserves harness check type so metric failures can be shown as non-gating score evidence`) pins the reader contract.

---

## Footgun: Dashboard aggregate facts and Home agent cards can use different agent sets

**Status:** active | **Created:** 2026-05-13 | **Evidence:** ACTUAL_MEASURED

**Prevention:** Change Home agent visibility in both `resolveDashboardManagedAgentIds` and the `runAuditBatch` fact-extraction path. Assert both `report.agentScores[].id` and `report.scopes.agent` from a fixture whose `.goat-flow/config.yaml` lists one agent while the registry expects all dashboard agents.

**Symptoms:** Home shows or hides agent cards differently from the aggregate Agent Setup scope, so aggregate `agent-instruction` can pass while the summary is meant to expose missing agents.

**Why it happens:** Aggregate scopes and per-agent cards are separate paths. Changing the route-level helper does not change the facts already extracted inside `runAuditBatch`, which needs the same managed agent ids before it derives either.

**Evidence:** `src/cli/server/dashboard-audit-routes.ts` (search: `resolveDashboardManagedAgentIds`) resolves the card ids; `src/cli/audit/audit.ts` (search: `runAuditBatch`) extracts facts once; `src/cli/facts/orchestrator.ts` (search: `managedAgentIds`) receives the shared set; `test/integration/dashboard-audit-api.test.ts` (search: `includes all supported agents even when config lists one`) caught the half-fix where cards moved to all agents while the aggregate scope still passed on one.

---

## Footgun: Dashboard agent-targeting uses activeRunner where it should use the failing or selected agent

**Status:** active | **Created:** 2026-05-03 | **Evidence:** ACTUAL_MEASURED

**Prevention:** `activeRunner` is the executor argument for `launchPreset` and nothing else. Resolve the target of a fix command, prompt body, `--agent` flag, or `agentFilter` from the audit data, for example `failingHarnessAgent()` in `home.html`. Generate a card's prompt from the same audit scope that produced its grade; a harness-scored card needs `harness: true` on the prompt API.

**Symptoms:** The Home "Fix First" card says `--agent claude` while Codex holds the failing harness check, or a Setup card grades an agent at 93% while the prompt below it says "All audit checks pass".

**Why it happens:** Runner and target are different roles, and several paths conflated them. The Setup cards scored from harness scope while `/api/setup` generated prompts with `harness: false`, so two surfaces on one page disagreed.

**Evidence:** `src/dashboard/views/home.html` (search: `nextActionCommand`) and (search: `harnessFixPrompt`) targeted `activeRunner`; `src/cli/server/dashboard-audit-routes.ts` (search: `/api/setup`) ran the audit without harness scope; `src/cli/prompt/compose-setup.ts` (search: `renderAuditFail`) omitted `scopes.harness`. Observed live on 2026-05-03 in a downstream project with Codex at 93% and Claude at 100%.

---

## Footgun: Hook cards can count agents the project never set up

**Status:** active | **Created:** 2026-12-12 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Check which agents the selected project uses before counting hook registrations or recommending Sync.
**Trigger phase:** READ

**Prevention:** Read the project switch, each agent’s registration and the delivery evidence separately. A disabled policy can keep its registration. Check for a missing agent record before calling a provider unsupported. Keep local repair steps visible even when historical delivery details are collapsed.

**Evidence:** Using `test/unit` as an unconfigured target, the Git guard returned four agent rows and zero Sync targets. In the framework checkout, all four agents had current registrations for both policy hooks. Chromium still showed 20 agent explanations across five cards, including 13 requests to recapture live delivery.

**Where to check:** `src/cli/server/hook-registrar.ts` (search: `readHookState` and `hookDrift`) reads every profile and compares installation with the saved choice. `src/cli/server/hook-managed-installation.ts` (search: `shouldReconcileAgent`) limits which profiles Sync touches. See `test/unit/hook-registrar-surfaces.test.ts` (search: `enables hooks only for a detected installed Codex surface`) and `src/cli/hook-contracts.ts` (search: `classifyHookEffectiveState`).

---

## Footgun: An enabled milestone timing hook can stay silent for every session

**Status:** active | **Created:** 2026-12-12 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Verify a reminder with a selected milestone before claiming the timing hook prompts an agent.
**Trigger phase:** VERIFY

**Prevention:** In a disposable checkout, use `plans time select` for the same provider and session as the event. Replay an eligible work call with the clock missing, running and paused. Expect one reminder for each missing or paused episode. Confirm that repeating the call stays quiet and that the hook leaves the clock unchanged. Live delivery needs a separate host observation.

**Evidence:** The Hooks page showed timing enabled for this checkout with no session selection. The registered Codex command stayed silent in an unbound replay. After selection it emitted a reminder before work, stayed silent while the clock ran and emitted one more after a pause. The built-in `timing-hook` check covers only the silent case.

**Where to check:** `src/cli/hook-verification-contracts.ts` (search: `unbound-session`) defines the check. `src/hooks/milestone-timing-advice.ts` (search: `claimTimingAdvice`) reads the session selection and records each reminder. [ADR-073](../decisions/ADR-073-opt-in-pre-tool-timing-advice.md) assigns clock changes to the milestone owner.

---

## Resolved Entries

> Historical record. These entries are no longer active traps.
