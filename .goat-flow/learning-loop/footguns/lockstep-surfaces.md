---
category: lockstep-surfaces
last_reviewed: 2026-12-19
---

**Scope:** Changes where adding or renaming one artifact obliges a matching edit on several other surfaces at once, and the partial-update failures that follow. Stale pointers, path validation, and evidence rot live in [docs-and-crossrefs.md](docs-and-crossrefs.md).

## Footgun: The `.goat-flow/.gitignore` rule spelling is duplicated as literals across template, audit, installer, and tests

**Status:** active | **Created:** 2026-08-18 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** A change to any rule in `workflow/setup/reference/goat-flow-gitignore` is a lock-step change: sweep `command grep -rn -E '"!?(learning-loop|skill-docs|hooks|plans|scratchpad|logs/[a-z]+)/' src test scripts` and update every literal in the same batch, then prove a hook toggle leaves a template-spelled file byte-identical.
**Trigger phase:** ACT

**Prevention:**
1. Treat gitignore rule text as a lock-step surface: template, `.goat-flow/.gitignore` mirror, `REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS`, `ensureHookGitignoreEntries`, the installer's `ensure_gitignore_entry` calls, and every fixture or regex that spells a rule. Prove the installer with a fresh `goat-flow install <tmp>` followed by `goat-flow audit <tmp>`.
2. Derive fixtures from `REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS`; where a fixture must be stale on purpose, say so in a comment.
3. Keep `test/unit/hook-registrar-surfaces.test.ts` (search: `byte-identical`), `test/integration/gitignore-shape.test.ts`, and the installer matrix's exact-byte assertion green after any rule edit.

**Symptoms:** Template, mirror, constant, and parity test all agree and the fast suite is green, yet a consumer who enables a hook ends up with one extra effective line in `.goat-flow/.gitignore` and a `goat-flow-gitignore` audit failure ("does not use the required order").

**Why it happens:** The parity test pins only the template against the audit constant. `src/cli/server/hook-managed-installation.ts` (search: `ensureHookGitignoreEntries`) appends its own literals, as the retired Bash installer did, and several tests carry hand-written fixtures (`test/integration/dashboard-server.helpers.ts`, search: `!hooks/**`; `test/integration/audit-build.test.ts`, search: `stay ignored`; `test/contract/skill-hardening-shared-3.test.ts`, search: `logs\/sessions`). A spelling change such as `!hooks/**` to `!**/hooks/**` leaves them all behind silently.

**Evidence:** During 1.16.0 on 2026-08-18 the template moved every slash-containing rule to the `**/` prefix while the constant, mirror, parity test, and 2071-test fast suite stayed green; `ensureHookGitignoreEntries` still appended `!hooks/**`, and a fresh install carried 43 effective lines and failed its own audit. `test/unit/hook-registrar-surfaces.test.ts` (search: `leaves a template-spelled goat-flow gitignore byte-identical`) failed 2 cases before the fix. Because that proved only the TypeScript toggle, `test/integration/setup-install-agent-matrix.test.ts` (search: `CLI installer must preserve the canonical goat-flow gitignore exactly`) now runs the real installer and compares exact bytes for every agent fixture.

---

## Footgun: Flipping a doctrine in one playbook leaves siblings citing the old stance

**Status:** active | **Created:** 2026-05-29 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 4 | **Latest occurrence:** 2027-01-02

**Prevention:** When you flip or extract a doctrine, grep sibling playbooks, instruction files, reference docs, and the full test tree for the old stance's exact wording and for every file that cites the changed owner by name, then reconcile them in one change. Grep the actual old phrase, not a guessed token: the first pass missed "Default to writing no comments" by grepping for "default-no-comment". Before paraphrasing a semantic anchor, find any contract outside the focused suite that pins it. A doc that says `X says "..."` must match X, and a qualifier's grammatical scope needs a contract test, because keyword presence cannot distinguish "A or B with Q" from "A, or B with Q".

- **Recurrence 2026-11-29:** A residue search for a removed command option covered `src`, `test`, `docs` and `workflow`, and missed `SECURITY.md` (search: `Target Checkout Execution`) and an active footgun entry. Search every tracked file with `git grep`, then exclude what you mean to keep.
- **Recurrence 2027-01-02:** A new rule in `test-selection.md` told agents to run a bug-fix test against the unfixed code. It left out the limit already stated in `.goat-flow/skill-docs/playbooks/security-regression-testing.md` (search: `Never stash, reset or check out files`), so an agent could have reverted uncommitted work to follow it. Before adding a rule to a playbook, search its siblings for the same action and carry over their safety limits.

**Symptoms:** A policy change passes its own review while a sibling still encodes and triages by the old stance, sometimes quoting a sentence that no longer exists. Drift parity and path resolution stay green because nothing moved; only the meaning changed.

**Why it happens:** Doctrine lives in prose spread across densely cross-referencing docs, and no structural check compares meaning.

**Evidence:** After `code-comments.md` flipped from "default no comments" to mandatory doc comments on 2026-05-29, `gruff-code-quality.md` still triaged `docs.missing-internal-function-doc` as "gold-plating the playbook forbids" and attributed that default to `CLAUDE.md`, which contains no such stance. ADR-059 narrowed the doctrine on 2026-08-14, and the first sibling rewrite let a "non-obvious contract" qualifier cover exported APIs as well as module boundaries; the corrected split is at `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` (search: `when the symbol is a public/exported API`). **Recurrence 2026-08-16:** the router paraphrased the examples exemption and failed `test/contract/comment-playbook-doctrine.test.ts` (search: `keeps examples correct and links the code-comment owner`) until `exempt from stylistic rewriting, not correctness, syntax, or security` was restored in both mirrors. The same preflight found `skill-quality-testing/tdd-iteration.md` describing clean controls without the contract's `no false finding, recommendation, or action` outcome, now stated verbatim (search: `The clean control produces no false finding`).

## Footgun: Adding an instruction-file section ripples across the manifest contract, templates, fixtures, and line target

**Status:** active | **Created:** 2026-05-29 | **Evidence:** ACTUAL_MEASURED

**Prevention:** Change `workflow/manifest.json` first: add the heading to `required_sections`, classify it once under `shared_sections` or `provider_delta_sections`, then update every live and setup instruction file and the lettered setup skeleton, plus downstream audit fixtures when the heading applies to consumers. Run instruction parity, the focused manifest and parity tests, and the line-budget checks together.

**Symptoms:** One new `## <Section>` heading fails seemingly unrelated contracts: canonical H2 order, live shared-section byte parity, setup-loop parity, downstream `instruction-sections-present` fixtures, skeleton coverage, and the hot-path line budget.

**Why it happens:** `workflow/manifest.json` (search: `"shared_sections"`) owns the heading list and the shared/provider partition; `scripts/check-instruction-parity.mjs` (search: `validateSectionPartition`) consumes it for live and setup files; `workflow/setup/reference/execution-loop.md` (search: `Required Sections`) is the human skeleton; audit fixtures model downstream files independently; and the manifest also holds the `line_target` budget.

**Evidence:** The 2026-05-29 `Commit Messages` addition needed lock-step edits across live files, setup guides, and the skeleton. On 2026-08-30, moving the last hardcoded parity ownership into the manifest staled the old script anchor and `stats --check` rejected it; the repaired contract is pinned by `test/unit/local-instructions.test.ts` (search: `rejects byte drift in a manifest-declared shared live section`) and `test/unit/manifest.test.ts` (search: `declares shared live sections, provider deltas, and Codex local discovery`).

---

## Footgun: Hook additions and renames cross runtime, dashboard, and audit surfaces

**Status:** active | **Created:** 2026-05-25 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 6 | **Latest occurrence:** 2026-12-03

**Prevention:** When adding, renaming, deleting, or moving policy ownership between hooks, update the whole lock-step list: canonical scripts, central self-test, registry entry, config default, installer copy list, the generated desired-state contract in `scripts/generate-managed-hook-desired-state.mjs`, managed installation and retirement in `src/cli/server/hook-managed-installation.ts`, scenario mapping in `src/cli/hook-verification-contracts.ts`, launch runtime and provider adapters in `workflow/hooks/hook-launch-runtime.mjs` and `workflow/hooks/hook-provider-adapters.mjs`, manifest `hooks[]`, per-agent config templates, installed mirrors, audit fact extraction, preflight self-test, parity, and runtime smoke, packaged-install coverage in `test/integration/packaged-hook-install.test.ts`, dashboard view and API when the response shape changes, CLI help, docs, code-map, architecture, changelog, and tests. Then grep the old hook id and run a runtime-shaped smoke through an installed hook. If a hook's ownership is checkout-local, exercise a separately initialized child Git checkout and require the feature to stay silent there even when the shared launcher resolves an enclosing managed root.

**Symptoms:** A hook script exists and passes its own smoke test while the registry, installer, manifest, preflight parity, audit facts, config templates, mirrors, and docs disagree about whether it is installed or togglable.

**Evidence:** The 2026-05-25 split touched `src/cli/server/hooks-registry.ts` (search: `deny-dangerous`), `src/cli/facts/agent/hooks.ts` (search: `LEGACY_GUARDRAIL_HOOK_FILES`), and `src/cli/hooks-command.ts` (search: `handleHooksCommand`) beside the self-test, manifest, installer, preflight, templates, and mirrors. **Recurrence 2026-05-26:** the `gruff-code-quality` rename failed `test/integration/audit-drift-checkdrift-hook-templates.test.ts` (search: `writeHookFixtures`) because the fixture copied only two guardrail files and had to copy all three split guards. **Recurrence 2026-08-15:** The 1.16.0 rollout confirmed surfaces the original list predates, each separately owned: `src/cli/hook-verification-contracts.ts` (search: `HOOK_VERIFICATION_CONTRACTS`), `src/cli/server/hook-managed-installation.ts` (search: `removeHookScripts`), `scripts/generate-managed-hook-desired-state.mjs` (search: `RETIRED_HOOK_SCRIPT_NAMES`), `workflow/hooks/hook-launch-runtime.mjs` (search: `captureHookProcessUntilDeadline`), `workflow/hooks/hook-provider-adapters.mjs` (search: `decodeHookLaunchContract`), and `test/integration/packaged-hook-install.test.ts` (search: `packaged hook installation canary`), the only coverage that runs archived package bytes.


**Recurrence 2026-09-16:** The change moved GitHub enforcement and verification scenarios but missed the audit probe and a scenario-count contract. The full suite caught four failures; final reference review also found a stale general-hook description and README scenario summary. Before freezing scope, trace the operand through audit probes, contract counts and every current ownership description. Evidence: `src/cli/audit/check-agent-deny-runtime.ts` (search: `configuredRuntimeProbes`), `test/unit/hooks-runtime-evidence.test.ts` (search: `must list the same shipped proof groups`), `src/cli/server/hooks-registry.ts` (search: `Block risky shell operations`), `workflow/hooks/README.md` (search: `covers shell secrets`).

**Recurrence 2026-12-03:** The optional milestone timing hook added a second default-off choice, two provider exclusions and a fifth verification group. Three exhaustive tests still described the earlier registry. Packaged disable removed its registrations but retained session selections. Check opt-out against both provider configuration and the hook's local state. A later packaged replay showed the same hook naming its parent milestone during a Read inside an independent child Git checkout because the launcher and timing evaluator assigned checkout ownership at different boundaries. The retired evaluator checked for nested repositories before claiming an episode. Keep the registry and verification groups in step. See `test/unit/hooks-runtime-evidence.test.ts` (search: `four fixed scenario groups`).

**Recurrence 2026-12-26:** Regeneration replaced the launcher while Codex still held a reminder command. Both shell calls and patches failed until the owner restored the installed launcher. A test of the finished installation missed the gap. Replay the saved command after each replacement and before retrying an interrupted upgrade. The retired reminder must stay silent with a missing or edited script. Both policy guards must still refuse invalid modes. Check `src/hooks/run-hook.mts` (search: `Never run a retired script`) and `test/unit/hook-launch.test.ts` (search: `unavailable hooks in a timing mode`). Keep ordinary install cleanup narrower than Sync. Using every Sync tombstone also removed the older checkbox guard during install. See `src/cli/server/hooks-registry.ts` (search: `INSTALL_RETIRED_HOOKS`).

The same removal left an extra disabled hook in the Codex audit expectation. Check `test/integration/hook-earlier-build-state.test.ts` (search: `selectedSurfaces`) when a default-off hook goes away. Keep glob advice specific to Bash while `src/cli/retired-paths.ts` (search: `function isRetiredHookGlob`) accepts only `.sh` patterns.

---

## Footgun: Adding a skill-playbook requires lock-step updates across 13+ surfaces

**Status:** active | **Created:** 2026-05-24 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 9 | **Latest occurrence:** 2026-12-18

**Prevention:** Work down the table in `docs/coding-standards/playbook-authoring.md` (search: `Add, rename or remove a playbook`). Then search for a sibling's basename without the `.md` extension to find both the compact inventory and full paths. Check each hit for a list that needs the new playbook. Treat any test that names the sibling as an inventory until its assertions prove otherwise. Then run `bash scripts/preflight-checks.sh`, which must name the new playbook in parity rows, and `npm test`, where `preamble-sync.test.ts` checks every `SHARED_ARTIFACT_MIRRORS` entry. If the playbook documents a CLI-only package, run `npx knip --no-progress` and add `ignoreDependencies` only after real npm-script or shell usage still leaves Knip blind.

**Symptoms:** The playbook exists in `workflow/skills/playbooks/` and `.goat-flow/skill-docs/playbooks/`, but one parity, audit, prompt, install, or docs surface is not enrolled, and the gap surfaces later as drift or missing setup context.

**Why it happens:** `workflow/manifest.json` is the nominal source of truth, but playbooks are hand-enumerated across the template, installed copy, manifest required files and `file_ownership`, installer copy lines, both README indexes, `scripts/preflight-checks.sh`, `test/integration/audit-build.test.ts`, `src/cli/audit/check-goat-flow.ts`, `src/cli/audit/artifact-templates.ts` (search: `SHARED_ARTIFACT_MIRRORS`), `src/cli/audit/skill-docs-contract.ts` (search: `STANDALONE_PLAYBOOK_FILES`), `src/cli/prompt/compose-quality-agent-setup.ts` (search: `Standalone playbooks`), `workflow/setup/03-install-skills.md`, `.goat-flow/code-map.md`, `test/integration/audit-drift.helpers.ts` (search: `SHARED_PLAYBOOK_FILENAMES`), `test/fixtures/projects/index.ts` (search: `HEALTHY_STANDALONE_PLAYBOOK_FILENAMES`), `test/contract/playbook-precedence-doctrine.test.ts` (search: `AUTHORITY_PLAYBOOKS`), and sometimes `knip.json`. The healthy-project and audit-drift fixtures still require manual registration. The unit playbook contract and the ADR-023 word-budget test read the source folder through `test/helpers/playbook-inventory.ts` (search: `standalonePlaybooks`).

**Evidence:** `code-comments.md` and `observability.md` shipped without full enrollment until later playbooks forced `scripts/preflight-checks.sh` (search: `if [[ -f workflow/skills/playbooks/code-comments.md`), `src/cli/audit/check-artifact-integrity.ts` (search: `SHARED_ARTIFACT_MIRRORS`), and `test/integration/preamble-sync.test.ts` (search: `SHARED_ARTIFACT_MIRRORS`). **Recurrence 2026-07-13:** the change registered `skill-playbook-authoring-sync.md` in manifest and audit surfaces, yet `workflow/install-goat-flow.sh` lacked its copy line and preflight, parity, setup-doc, architecture, code-map, and quality-prompt enrollment were missing; preflight also rejected a worked YAML example that repeated the installed version as `1.13.1 | 1.13.1`, so examples now use an unquoted `CURRENT_VERSION` sentinel. Reproductions: `test/integration/setup-quality-lifecycle.test.ts` (search: "keeps setup, audit, prompts, and report history on the selected consumer") and `scripts/preflight-checks.sh` (search: "Installed shared reference"). **Recurrence 2026-08-24:** `writing-agent-facing-instructions.md` found five more surfaces, and the fresh-install assertion in `test/integration/setup-quality-lifecycle.test.ts` (search: `must reach a fresh consumer install`) became registry-driven over `STANDALONE_PLAYBOOK_FILES`; a sixth, the `## Project Authority` requirement in the precedence contract, stayed green locally and was caught by external review. **Recurrence 2026-10-11:** `preamble-sync.test.ts` became registry-driven over `SHARED_ARTIFACT_MIRRORS`, which removed the literal playbook paths that `test/contract/test-selection-playbook-doctrine.test.ts` (search: `ENROLLMENT_OWNERS`) still required there; the registry row already proved that enrollment, so the redundant owner row was removed. A surface that stops hand-enumerating must also release the contracts that enforced its enumeration.

**Recurrence 2026-11-29:** `goat-flow audit . --check-content` reported `ai-image-creation.md` missing from the compact inventory in `.goat-flow/code-map.md` after the installed tree gained its entry. Update both listings (search: `= ai-image-creation,`). The parser reads the compact inventory in `src/cli/audit/check-factual-semantic-drift.ts` (search: `readCodeMapPlaybookInventory`).

**Recurrence 2026-12-05:** After the word-budget test switched to the folder inventory, the doctrine suite still searched its source for the literal filename `test-selection.md`. The learning-loop check also found a stale reference here to the removed list. `test/contract/test-selection-playbook-doctrine.test.ts` (search: `includes test-selection.md in the inventory`) now checks membership directly. When replacing a hand-written list, search for its symbol as well as its filenames.

**Recurrence 2026-12-08:** A recorder script registered beside its playbook passed the sibling-filename search, the focused suites and two install trials, then failed `npm run check:touched`. `test/contract/playbook-registration.test.ts` (search: `registers each source file under its installed name`) compares the registries with the folder inventory, which listed Markdown only, so the script's three rows were orphans. The inventory now lists scripts separately (`test/helpers/playbook-inventory.ts`, search: `playbookScripts`). A contract that reads the folder names no sibling, so the filename search cannot find it. Run `node --import tsx --test test/contract/*.test.ts` after any registration change, before the install trials. The architecture row that listed the playbooks was a second parsed surface, and a script named inside that list was reported as a malformed playbook item in a trial project. Since 2026-12-24 the row only points to the index, so a playbook change no longer touches it. `audit --check-content` reads that row as a list only when names follow the pointer (`src/cli/audit/check-factual-semantic-drift.ts`, search: `readArchitecturePlaybookInventory`).

**Recurrence 2026-12-16:** Two security playbooks were registered in every source owner, and the drift, build and fixture suites that run from source passed. The installer round-trip suite still reported both pairs missing from `SHARED_ARTIFACT_MIRRORS`, because `test/integration/audit-drift-checkdrift-installer-round-trip-fixture.test.ts` (search: `dist/cli/cli.js`) runs the compiled CLI. It passed after `npm run build`. Rebuild before running the drift suites when a registry changes.

**Recurrence 2026-12-18:** Searching for `dependabot.md` found the installed tree in `.goat-flow/code-map.md` (search: `= ai-image-creation,`) but missed the compact list. The package tests installed `vulnerability-report-triage.md` while the content audit reported `skill-playbook-inventory-drift`. In `src/cli/audit/check-factual-semantic-drift.ts`, `readCodeMapPlaybookInventory` reads the first comma-separated list. Search for `dependabot` to see both locations.

---

## Footgun: Hot-path agent instructions drift unevenly across agents

**Status:** active | **Created:** 2026-04-27 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 3 | **Latest occurrence:** 2026-12-19

**Prevention:** Compare the same decision in `CLAUDE.md`, `AGENTS.md` and `.github/copilot-instructions.md`. Split long rules before they hit the limit in `scripts/check-instruction-parity.mjs` (search: `MAX_INSTRUCTION_LINE_CHARACTERS`). Keep commands under Essential Commands and use complete repository-relative paths in Router Table code spans. Run both `npm run check-instruction-parity` and `bash scripts/check-path-integrity.sh .`.

**Symptoms:** Agents get different commands for the same task, or all three files agree on a path that fails preflight.

**Why it happens:** `scripts/check-instruction-parity.mjs` (search: `validateSharedLiveSections`) compares shared sections, including Essential Commands, byte for byte. `workflow/manifest.json` (search: `provider_delta_sections`) allows Autonomy Tiers and Router Table to differ by agent. Path integrity checks whether the listed files exist.

**Evidence:** A 2026-04-27 quality review found `.github/copilot-instructions.md` still told Copilot to run only the slow suite while the other files used the full release gate. The release command now sits at `.github/copilot-instructions.md` (search: `test:full`). The same pass found `AGENTS.md` skill-reference rows omitting topical files. The rows are now split at `AGENTS.md` (search: `Skill reference (meta)`).

**Recurrence 2026-09-23:** Adding a hook-policy boundary took the `Boundaries:` line to 803 characters in all three files and failed the preflight parity check. Removing one word brought it to 795.

**Recurrence 2026-12-19:** All three Hooks rows agreed, but preflight rejected two bare filenames and each word in `npm run generate:hook-runtime` as missing paths. `scripts/check-path-integrity.sh` (search: `for ref_path in $ref_paths`) checks each word against the project root. Moving the command and qualifying both filenames fixed the failure.

## Footgun: An ordered decision vocabulary republished on several surfaces can disagree while every gate stays green

**Status:** active | **Created:** 2026-09-08 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** When a value list carries meaning in its order - "first match", precedence, a fallback chain - assert the sequence as a sequence on every surface that republishes it. Membership assertions cannot see a reordering.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:**
1. Before editing a list whose surrounding prose says "first match", "in order", "otherwise", or "falls back to", find every surface that republishes it. goat-security's posture values live in four: the skill's Phase 5 bullets, the skill's own `Posture:` report field, the `/goat-security` section of `docs/skills.md`, and the `security` dashboard preset.
2. Extract each surface's sequence and compare sequences, not members. `test/contract/skill-hardening-security-1.test.ts` (search: `keeps posture precedence and degradation flags identical on every surface`) reads the Phase 5 bullets by their backticked-token shape, parses the bracketed report field, and orders the two prose surfaces by first appearance inside their own precedence sentence.
3. A value that appears in two enumerations is usually two facts, not a duplicate. `specialist-unavailable` sits in both the `Specialist:` field and the `Degradation flags:` list: one records the cross-check outcome, the other is what makes an unrun cross-check withhold clearance. Removing either placement silently drops a rule, so trace what reads each list before treating one occurrence as redundant. The behavioural half of this is `.goat-flow/learning-loop/lessons/agent-behavior.md` (search: `A written repair list is a diagnosis, not a proof`).

**Symptoms:** Every contract suite, word budget, drift check, typecheck, formatter and plan check passes, and two agents reading two published copies of the same protocol report a different decision for identical findings.

**Why it happens:** Guidance contracts here match phrases. `assertMatchesAll` proves each posture bullet exists and each flag name appears somewhere; no assertion compared one surface's ordering with another's. Reordering costs no words, so the word-budget cap does not see it. The four copies live in separate files that no single parity check spans - the four-root parity check covers the skill mirrors, not the public documentation or the dashboard preset.

**Evidence:** Measured 2026-09-08. Phase 5 ranked `accepted-risk` above `needs-decision` while the report field, `docs/skills.md` and the `security` preset ranked them the other way; all four say "first match top-down", so a report carrying both a Critical/High accepted risk and a Critical/High probable finding resolved differently depending on which copy the agent read. No gate found it; independent readings of the four surfaces did. Restoring the pre-fix bytes and re-running the two security suites reproduced it as `# pass 14`, `# fail 4`, with the ordering assertion printing `+ 'accepted-risk'` above `- 'needs-decision'`. Anchors: `workflow/skills/goat-security/SKILL.md` (search: `first match top-down`), `docs/skills.md` (search: `Every report maps one posture`), `src/dashboard/preset-prompts.json` (search: `Map one posture, first match top-down`).
