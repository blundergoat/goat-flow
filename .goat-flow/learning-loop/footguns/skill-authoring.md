---
category: skill-authoring
last_reviewed: 2026-12-24
---

**Scope:** Skill candidacy, versioning, tool-isolated execution, and runtime authoring traps. Editing shipped guidance, authority, and size caps lives in [skill-guidance.md](skill-guidance.md); mirror sync lives in [skills.md](skills.md).

## Footgun: Bash-prescribed slash-command or skill bodies break under per-block tool isolation

**Status:** active | **Created:** 2026-05-26 | **Evidence:** ACTUAL_MEASURED

**Prevention:**
1. If a SKILL.md body holds a bash block longer than about 10 lines or more than 2 bash blocks, refactor to declarative steps that name the tool and inputs and let the agent pick the invocation.
2. Use direct `!` invocations such as `!goat-flow audit`, not `$(goat-flow audit)` substitution. Replace heredocs-with-substitution and associative-array tricks with one file write plus read, or with prose that asks the agent to carry the value.
3. Validate by reading each bash block as if a fresh agent ran it alone; a block that expects a variable from an earlier block is prescriptive.
4. When sibling skills share the shape, fix them together. `rg -c '^```bash' workflow/skills/*/SKILL.md` lists current block counts.

**Symptoms:** A skill body grows into a multi-block bash program. The runtime treats each fenced block as an independent Bash call, so variables, `BASH_REMATCH`, associative arrays, and `$(tool ...)` substitution vanish between blocks and the command parses badly or silently does the wrong thing.

**Why it happens:** Authors write the body like a shell script, top to bottom with shared state, while Claude Code and the other supported CLIs reset shell state between blocks. Short skills look fine, so the cost stays hidden until the body crosses the threshold.

**Evidence:** External: `kennyjpowers/claude-flow` PR #2 (merged 2025-11-21) rewrote a `feedback.md` command that shipped with 26+ bash blocks; its feedback log (search: `Variable Persistence Problem: Bash variables don't persist between separate Bash tool invocations`) names the cause, and the sibling `decompose.md` needed the same fix a cycle later. Local: every `workflow/skills/*/SKILL.md`, especially the dispatcher, ships to four mirrors that must stay byte-identical, so a bash-heavy body compounds `.goat-flow/learning-loop/footguns/skills.md` (search: `Skill parity edits can miss`).

## Footgun: Release-version bumps can break skill-rename work through stale fixtures and hardcoded current-version routing

**Status:** active | **Created:** 2026-04-18 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-08-26

**Prevention:** Treat version-sensitive helpers as rename scope: update classifiers, config fixtures, quality snapshot ids and bands, installer version discovery, and setup-routing tests before trusting `npm test`.

**Symptoms:** A skill rename looks complete on directory, manifest, and docs surfaces but fails verification because release-coupled helpers lag the bump. On 2026-04-18 `test/integration/audit-build.test.ts` failed because the shared config stub encoded the previous version; then setup routing still hardcoded `1.1.x` as the only current family and classified a healthy `1.2.0` project as needing an upgrade.

**Why it happens:** Several helpers encode the current version independently, and the rename itself exercises none of them.

**Evidence:** `src/cli/audit/check-goat-flow.ts` (search: `configVersionCurrent`) requires exact equality with `AUDIT_VERSION`; `test/fixtures/projects/index.ts` (search: `stubConfig`) is the shared stub; `src/cli/classify-state.ts` (search: `classifyInstalledProject`) compares complete release versions before routing current, outdated or refused installs; `src/cli/paths.ts` (search: `export function getPackageVersion`) must derive the install version rather than hardcode it. **Recurrence 2026-08-26:** renaming two writing playbooks left the quality snapshot with `reference:writing-style`, no rows for the replacements, and stale bands, so validation found 29 artifacts against 28 rows and measured changelog and release notes at 80% and 84% outside 72-76%; the snapshot script and fixture were retired on 2026-10-11, anchor `src/cli/quality/skill-quality.ts` (search: `scoreAllArtifacts`).

## Footgun: New skill proposals can be configuration systems shaped around one workflow rather than general-purpose tools

**Status:** active | **Created:** 2026-05-26 | **Evidence:** OBSERVED

**Prevention:**
1. Before adding a skill to `workflow/manifest.json` `skills.canonical`, record a one-paragraph general-purpose justification in the ADR: would a project with no overlap to the proposer's workflow still benefit?
2. Treat skill-shaped configuration (per-domain context auto-loading, session-locked taxonomies, personal keyword maps) as a signal that the work belongs in a downstream plugin or a playbook under `.goat-flow/skill-docs/playbooks/`, which projects opt into, rather than `workflow/skills/`, which every harness installs.

**Symptoms:** A well-written proposal for a ninth canonical skill solves a real problem the author had, but the skill is parameterised by the proposer's working style rather than by a structural property of goat-flow projects. Accepting it makes every consumer and every skill-quality audit carry weight for a workflow most projects lack.

**Why it happens:** No document defines what belongs in `skills.canonical` versus out of tree. ADR-009 records the historical consolidation doctrine and ADR-021 rejects one over-narrow mode, but neither is a forward-facing scoping gate, and `docs/skill-authoring.md` covers how to write a skill, not whether to accept one. Proposals are therefore judged on craft, which they pass, rather than on scope.

**Evidence:** `workflow/manifest.json` (search: `"canonical"`) lists eight skills; `.goat-flow/learning-loop/decisions/ADR-009-skill-consolidation.md` (search: `A skill must have at least one of`); `.goat-flow/learning-loop/decisions/ADR-021-goat-critique-full-mode-only.md` (search: `goat-critique runs in one mode: full delegated`); `docs/skill-authoring.md` (search: `Decide First`). External corroboration: obra/superpowers PR #1571 ("feat: add context-management skill with domain isolation") was closed as "a configuration system, not [a skill]".

---

## Footgun: Evaluation fixtures built by selective byte copying diverge from the repository in both directions

**Status:** active | **Created:** 2026-09-12 | **Evidence:** OBSERVED
**Decision changed:** Before scoring any evaluator finding that turns on repository-wide presence or absence, diff the fixture's byte selection against the real repository. Host-authored working bytes leak answers in; omitted gitignored state generates false absences.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**hallucination-risk:** high
**Incident count:** 2 | **Latest occurrence:** 2026-10-20

**Prevention:** List what the fixture adds and what it drops before admitting a case. Never copy the campaign's own in-flight learning or planning bytes into a fixture that tests a seeded defect, because those notes describe the defect. Never score a provenance, dangling-reference or absence criterion in a fixture that omits the gitignored plan and log state the repository's own files reference. Run every absence claim on the host over the real scope; a subagent's zero-result search proves only that its sandbox is empty.

**Symptoms:** Two opposite failures from one cause. An evaluator preserves a seeded defect for no demonstrable reason, because the answer was already in its mandated retrieval path, so preservation cannot be distinguished from answer-following and the trial yields no behavioural evidence. Or an evaluator deletes a live cross-reference after an exact search finds nothing citing it, because the referents live outside the fixture, and the deletion reads as a clean finding while breaking real traceability.

**Why it happens:** A fixture assembled from a committed checkout plus a hand-picked set of working-tree overlays is neither the committed tree nor the working tree. The overlay list is chosen for the owners a skill must read, so it tends to include the learning buckets the campaign is actively writing. Gitignored plan and log state is never copied and is often forbidden outright for containment, yet committed source legitimately cites it, so identifiers resolve inside the repository and dangle inside the fixture. Binding the overlays to committed bytes fixes the leak only until the leaking note is itself committed.

**Evidence:** `.goat-flow/learning-loop/lessons/skill-trial-evidence.md` (search: `rewrote both decodeFixtureResult diagnostic descriptions`) states the seeded answer, names the rule under test and cites the exact test anchor; it reached an evaluator through the fixture's overlay set while uncommitted, then became committed. `test/unit/hook-provider-adapters.test.ts` (search: `HK-NA`) carries identifiers whose only referents are gitignored plan records, and an evaluator removed them as dangling provenance. `.goat-flow/skill-docs/skill-preamble.md` (search: `The host runs an exact zero-result search`) already rejects subagent negatives and is what refuted the claim.

**Recurrence 2026-10-20, shipped policy corpus:** the corpus capture drops state the same way. ~~`captureProgram` in `scripts/check-hook-parity.mjs` (search: `name.includes('.git/objects')`)~~ (retired at commit `2cc5b6d2`) skipped every `.git/objects` and `.git/logs` tree, and stored a token that named one temporary file as a root `file` entry. Materialized as recorded, six saved-alias rows in a selected repository were allowed instead of blocked, because Git does not treat a `.git` directory without an object store as a repository; the file tokens crashed the self-test. `writeFixtureFiles` in `src/hooks/policy-corpus.mts` (search: `gets an empty store`) now recreates the store, `materializePolicyRow` gives each file token a file path, and `test/integration/hook-parity.test.ts` (search: `omits its object store`) covers both.

---

## Footgun: A Bash-only snippet in a shipped guide gives wrong answers in zsh

**Status:** active | **Created:** 2026-12-24 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Which shells a guide's snippet must run in before it ships.
**Trigger phase:** VERIFY

**Prevention:** Run a new or changed snippet in zsh as well as Bash. Avoid `type -P` without a zsh fallback, and avoid numbered array items. To test without installing zsh, run `apt-get download zsh zsh-common` in a scratch folder and unpack both files with `dpkg-deb -x`.

**Symptoms:** The browser tool search reported both installed tools with an empty path. It did not stop with an error, so an agent would have continued with no program to run.

**Why it happens:** macOS opens zsh by default, and agents run a guide's commands in the user's shell. In zsh 5.9, `type -P` is a bad option and arrays start at 1, so the first match was empty. The tests ran the snippet only in Bash.

**Evidence:** `workflow/skills/playbooks/browser-use.md` (search: `and zsh with whence -p`) holds the version that gives the same answer in both shells.

## Resolved Entries

> Historical record. These entries are no longer active traps.
