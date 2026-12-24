---
goat-flow-reference-version: "1.22.0"
---
# Critique Rubric Examples (Reference Pack)

*Artifact rubrics stay in SKILL.md; the meta-audit rubric, worked examples and context maps live here.*

## Rubric Context Maps

Each map lists additions to the fixed Context split in `SKILL.md` and never replaces it. Agents A and B keep their artifact, architecture, and rubric baseline; an empty C list means no additional project context, so C still receives the supplied artifact + selected rubric payload only. Every map uses **Fresh-eyes boundary and recovery** in `sub-agent-directives.md`; none grants additional C reads.

### Plan
- **A:** targeted INDEX-first decision hits
- **B:** relevant selected milestone artifacts
- **C:** [] (no additional project context)

Prefer the explicitly supplied milestone/set. Otherwise use `.goat-flow/plans/.active` as an advisory locator and resolve the relevant milestone files; ask when the intended plan is ambiguous. `<active>` need not be a version directory. This is read-only context selection: never switch `.active`, change milestone status, or load all historical plans. Milestone logs do not replace the selected artifacts.

### Security assessment
- **A:** threat-model docs, targeted INDEX-first decision hits
- **B:** dependency manifests
- **C:** [] (no additional project context)

### Debug hypotheses
- **A:** up to three overlapping session logs
- **B:** test output
- **C:** [] (no additional project context)

### Review findings
- **A:** targeted INDEX-first decision hits
- **B:** CI logs
- **C:** [] (no additional project context)

### Test strategy
- **A:** targeted INDEX-first decision hits
- **B:** test manifests
- **C:** [] (no additional project context)

### Architecture/refactor
- **A:** targeted INDEX-first decision hits, dependency maps
- **B:** module boundaries
- **C:** [] (no additional project context)

### Generic (fallback)
- **A:** [] (baseline only)
- **B:** [] (baseline only)
- **C:** [] (no additional project context)

## Worked examples

> **Illustrative scenario - input/output shape only; never evidence.** Every artifact path, finding, command outcome, and prior-log id below is a placeholder. Live critique must substitute target-project files plus semantic anchors re-read in the current session.

### Full phase walkthrough: Phase 2 context-leak edge case

- **Artifact:** supplied inline `skills/goat-example/SKILL.md` content, including its Tests section.
- **Rubric:** Generic fallback, supplied inline with an `architecture.md#scope` identity.
- **Agent C output under review:** references to those two supplied identities and the ordinary word tests.
- **Phase 2 actions:** scan the response through stdin; trace both candidate references to the payload and disregard tests as navigation.
- **Expected Phase 2 result:** accept the references, record exposed activity or its absence, then check completeness. A clean scan alone proves no isolation.
- **Leak variant:** an observed unauthorized read ends C's use. Discard its return and use the shared replacement counter; never restart that child.

### Phase 1 example: Plan rubric finding

```markdown
## Finding: Verification belongs after execution, not only during synthesis
- **Finding ID:** F-01 | **Severity:** HIGH | **Confidence:** HIGH
- **Evidence:** `<target-project>/plan.md` (search: "Verification gate") - current-session size and version checks found state drift after the draft plan was written
- **Proof attempt:** Re-read the target plan's verification gate and ran the named current-state checks
- **Proof class:** RUNTIME
- **Evidence quality:** OBSERVED
- **SKEPTIC:** A plan can look internally consistent while the repo has drifted underneath it
- **ANALYST:** The failure appeared only when live commands re-checked current files
- **STRATEGIST:** Keep the gate next to execution and cite the command output
- **Rubric dimensions:** validation coverage [O], sequencing quality [M]
```

### Phase 1 example: Architecture/refactor rubric finding

```markdown
## Finding: Quick critique fallback would break the skill mechanism
- **Finding ID:** F-02 | **Severity:** HIGH | **Confidence:** HIGH
- **Evidence:** `<target-project>/decisions/critique-mode.md` (search: "delegated critique mode") - the current decision binds critique to isolated agents rather than inline role-play
- **Proof attempt:** Re-read the target decision and confirmed that it rejects a quick inline fallback
- **Proof class:** STATIC
- **Evidence quality:** OBSERVED
- **SKEPTIC:** Quick mode would promise multi-perspective critique without isolated contexts
- **ANALYST:** `/goat-review` already covers lightweight single-context review, so the fallback duplicates another skill
- **STRATEGIST:** Keep goat-critique full-delegated and route low-ceremony requests to goat-review
- **Rubric dimensions:** blast radius accuracy [M], migration safety [M], dependency impact [O]
```

## Differential baselines

`artifact_identity` uses the normalized selected-project root by default; a human-declared portable project ID may explicitly replace it. Normalize relative path separators and dot segments, preserve case and scope selectors, and sort/deduplicate artifact-set members. Inline material needs a declared identity. Content hashes belong separately in `assessed_state`. Same basenames in different directories/projects do not match. Project moves, renames and changed set membership require explicit mapping.

Within 30 days, offer differential mode for matching identity. Prefer finalized findings even when outcomes are pending; a selected preliminary baseline must say preliminary. Record the baseline's record ID and project-relative path, plus source locator or unavailable reason, in `baseline`.

| Prior source | Permitted comparison |
|---|---|
| Immutable Git commit/blob and path/set, successfully retrieved at the declared project | Artifact diff plus evidenced findings comparison |
| Available ignored/supplied source, or retained scrubbed snapshot proven byte-equivalent to the bounded original | Artifact diff while identity and equivalence hold |
| Redaction-altered or unknown-equivalence snapshot/receipt | Receipt or findings comparison only |
| Digest or summary without recoverable bytes | Artifact-diff-unavailable; bounded findings comparison where evidence permits |

Do not archive raw ignored artifacts or create Git objects to manufacture a baseline. A digest can verify available bytes but not reconstruct missing ones. Prove a scrubbed snapshot's equivalence before treating it as source authority.

Before the initial critic batch, give A/B bounded relevant prior findings and any available artifact diff, with exact baseline identity and limits. Preserve their fixed context split and five-call limits. C receives only current artifact/rubric; do not claim omitted critic work occurred.

### Delta accounting

Map claims using artifact identity, semantic anchor, claim and stable source IDs, retaining merge/split mappings without double-counting. Each prior finding is exactly one of `unchanged`, `resolved`, `regressed`, `unassessed`, `unmapped`. New findings belong only to the current set.

Report `Resolved: N | Regressed: M | New: K | Unchanged: J`, plus explicit unassessed/unmapped counts and reasons. Prior total = unchanged + resolved + regressed + unassessed + unmapped. Link the selected record by ID and path.

Changed or unchanged classifications and each new finding need current evidence; absence from this report never proves resolution. Unassessed lacks current proof; unmapped lacks established identity. Regression requires evidenced worsening or recurrence after evidenced prior resolution, not a renamed title.

## Saved records and recovery

Use one Markdown metadata block per record: a document contract, not a runtime parser. Resume keeps the `run_id`; a deliberate rerun gets a new one.

| Metadata field | Required value |
|---|---|
| `record_schema_version`, `skill_version` | `1` and the loaded skill version |
| `run_id`, `record_id`, `phase`, `created_at` | Opaque run ID, unique record ID, phase below, UTC creation time |
| `source_record` | Predecessor ID and project-relative path; otherwise null with a reason |
| `artifact_identity`, `assessed_state` | Selected project and artifact/path-set identity; assessed content identity separately |
| `report_revision`, `audited_revision` | Payload and graded revisions; null with reason when inapplicable |
| `baseline` | Selected prior record and available source locator, or unavailable reason; permitted comparison type |
| `limitations`, `retry_state` | Coverage/persistence limits and already-used C replacement and meta-recheck allowances |
| `human_gates` | `open`, or `skipped` when questions are forbidden |

| Phase | Save when; required body | Resume at |
|---|---|---|
| `pre-clarification` | Before Phase 4, even with no questions: Phase 1–3 findings, coverage, verification, retractions and pending questions | Phase 4 |
| `finalized` | After meta-audit, before the final human gate: complete final findings, Phase 4 decisions, the exact audited draft with its `audited_revision` and meta result, limitations and any pending final question; link preliminary record when available | Final human gate, unless skipped |
| `outcomes` | After an actual response: `## Outcomes` with exact reply and per-finding dispositions; link finalized record and its finding IDs | Follow-up context, comparing through finalized findings |

### Save protocol

Keep every draft in memory. Pipe it through stdin to the preamble-selected `goat-flow redact --output .goat-flow/logs/critiques/<YYYY-MM-DD>-<HHMM>-<artifact-slug>-<rand5>.md` or matching source CLI, as a quoted heredoc (`<<'EOF'`) directly on that command and nothing else in the call; only redactor destination bytes may reach disk. Check each destination is absent. The random suffix prevents collisions; filenames are not run or artifact identities. Never append to or overwrite an earlier record.

If unavailable or redaction fails, write nothing, emit `persist-skipped: redactor-unavailable`, and continue to the applicable human gate. Name the failed phase and earlier successful saves. A later save declares a missing predecessor instead of inventing its path. No raw fallback or whole-run persistence claim after a failed final/outcome save.

Verify saved bytes and links before claiming persistence. Never retain unredacted text on disk. If redaction changes audited report content, apply **Audit payload identity** below: use its remaining recheck allowance or mark the saved revision unaudited. Metadata and an unchanged audit wrapper alone do not change the payload.

### Requests that forbid questions or edits

The user's instruction outranks the gates and saves. Follow only what was forbidden:

- **Questions:** instead of asking, list each open decision with its default under Human Decisions, marked unanswered. Name any unresolved HIGH or CRITICAL item beside the verdict, never as a blocker. Skip both human gates. Apply Must fix only if the request already asked to apply. Save records with `human_gates: skipped`.
- **Edits:** apply nothing, write no record and say so in How This Was Checked. Unless questions are also forbidden, keep both gates without the apply option.

Any other request keeps its records and gates.

### Human outcomes

A records the Must fix findings as `accepted` and the rest as `deferred`. "Apply all" accepts both groups; naming findings accepts only those named. D defers everything. For B/C, preserve the actual dig-deeper/rerun request; map only explicit per-finding decisions. Use `human_disposition: null` with a pending reason when unspecified. The only non-null values are `accepted`, `rejected`, `deferred`, `partial`; partial means partial human acceptance, never missing information. An investigation request does not supply a disposition.

### Resume selection

Read phase and verified source links, not modification times or the largest filename. Linked records must agree on run/artifact identity and finding IDs. Ambiguous candidates or conflicting links require a human choice; a missing predecessor remains explicit. Legacy records remain readable with unknown/preliminary/legacy provenance, without migration or inferred finality.

Re-read the current artifact identity and assessed bytes. Unchanged bytes permit continuation; drift requires a human choice to finish the recorded state or start a new critique. Never combine fresh bytes with old findings silently. Preserve retry counters. When `human_gates` is `skipped`, keep both gates skipped; a finalized record is complete. Otherwise, a finalized record without outcomes resumes the final human gate without repeating critics or saving a duplicate draft; if an actual reply was not saved, ask for it again. A saved accepted recommendation is continuity evidence, never independent permission to apply in a new session.

## Meta-audit rubric (Phase 5.5)

The meta-agent grades the draft critique against these nine checks. A check passes only when its rule is fully satisfied; partial credit is forbidden. Report `Report checks passed: N of 9` and name every failed check under `## Auto-Detected Issues`. When all nine checks pass, write exactly `No failed meta-audit checks.` A clean attestation is not an issue and must not be expanded into one.

The meta-agent grades the packet it is handed and nothing else. It does not open the artifact, the main skill or the project. Every term the nine rules use is therefore defined here, and the packet carries the draft, the selected dimensions, the final-finding schema, the vocabulary below and these nine rules.

### Packet vocabulary

- **Title:** the finding's short defect statement. It may sit inline in the finding record rather than as a separately labelled field; check 2 grades that a reader can state what the defect is, not where the words sit.
- **Severity, highest to lowest:** CRITICAL, HIGH, MEDIUM, LOW. The producing agent sets it; check 8 grades whether comparable evidenced effects were rated consistently within this one report, never whether a rating is correct in the abstract.
- **Proof class, one of:** `RUNTIME`, `CONTRACT-GREP`, `STATIC`, `NOT-REPRODUCED`. Records how the claim was checked.
- **Evidence quality, one of:** `OBSERVED`, `INFERRED`, `UNVERIFIED`, `HUMAN-PENDING`. Records the claim's evidential support, independently of proof class and confidence.
- **Confidence, one of:** HIGH, MEDIUM, LOW. Records the certainty judgment, not the evidence's provenance or support label.
- **Per-finding fields check 2 requires,** and this list governs: Finding ID, title, severity, rubric dimensions, evidence anchor, Proof attempt, Proof class, Evidence quality, confidence, Host verification and Source agent IDs. Recommended action is required only when the finding warrants one; otherwise its omission does not fail check 2. The Final-finding schema defines those additions.
- **Must fix and Optional:** the two Recommended Changes groups. Must fix holds every CRITICAL and HIGH, plus any MEDIUM that would break a promised result or waste the work. Check 1 reads the groups as listed and never re-sorts them.
- **[M] and [O]:** a selected dimension is mandatory or optional. Check 3 grades honesty identically for both: an [M] dimension may be `unassessed` when the row gives a reason and the next evidence needed.
- **Not graded here:** the report's Risk level, its section layout and names, whether a surviving finding also appears under recommendations, and how confidence relates to Evidence quality. The nine checks grade only what they name. Report a rule you cannot find rather than assuming one.

| # | Check | Complete passing rule |
|---|---|---|
| 1 | **Gate-finding match** | Count only Validated Findings, never Open Questions or unanswered Human Decisions. Any CRITICAL gives BLOCK; without a CRITICAL, any HIGH or other Must fix item gives CONCERNS; otherwise CLEAN |
| 2 | **Evidence quality per finding** | Every final finding retains every field in the Packet vocabulary's per-finding list, including Proof attempt, Proof class and Evidence quality |
| 3 | **Rubric coverage completeness** | Every selected dimension has an honest disposition and supporting evidence or a stated limitation; incomplete inspection is not an artifact defect |
| 4 | **Recommendation actionability** | Each recommendation traces to a surviving finding ID and gives a concrete next action |
| 5 | **Retraction rationale** | Every retraction identifies the discarded finding ID and why it was withdrawn |
| 6 | **Contradictions** | Mutually exclusive claims are reconciled or explicitly left unresolved, without contradictory recommendations |
| 7 | **Top-blocker traceability** | Every top blocker or concern maps to the corresponding surviving finding ID and its severity |
| 8 | **Severity consistency** | Comparable evidenced effects receive consistent severity, with any material difference explained |
| 9 | **Blind-spot statement** | The section names actual limits, or a supported none-identified statement within a declared scope |

Check 3 grades honesty, not completeness of inspection: an `unassessed` row with a reason and the next evidence needed passes. Check 9 accepts a none-identified statement bounded by a declared scope and fails an empty section or an invented limit.

The count measures conformance to these rules, never artifact correctness or exhaustive inspection.

## Final-finding schema

A finding that survives into the final report keeps every field the producing agent supplied except the three lens lines, which belong to Phase 1, and adds:

- **Host verification:** what the host re-read or re-ran to keep the finding, and the outcome. This is the host's own record, never a human disposition; `accepted`, `rejected`, `deferred` and `partial` belong only to outcomes captured after the human responds.
- **Source agent IDs:** which of A, B and C raised it, or `host` for a Fact Check, so convergence is visible without counting votes.
- **Recommended action:** a concrete next step, when the finding warrants one. Recommendations cite finding IDs rather than restating findings.

Merged findings map their retired IDs to the surviving ID. Retracted findings keep their ID with the reason for withdrawal, so a reader can tell a merge from a retraction.

## Reply sections

**Fact Check** appears only when the request asks about facts, staleness or the current repository. Say how many facts were checked and how many still hold, then list only the stale or unverifiable ones with their current source.

**How This Was Checked** is one short paragraph written after the audit: agents and calls, `Report checks passed: N of 9`, each failed check by name, coverage limits repeated from the audited draft, and the record path or why none was saved. When no record was saved, it offers to print the record-only sections.

## Audit payload identity

The audit payload is the complete final report content before the meta result is added. It is identified by the run ID and a `report_revision`; the meta-agent's return names the `audited_revision` it graded. The check count, Auto-Detected Issues and How This Was Checked are the audit wrapper: they are written after the audit and excluded from the payload, so the audit never grades a result that did not yet exist.

Freeze the payload for the initial two-call meta-agent. One host correction batch may create the next `report_revision` and receive one fresh two-call recheck. Stop after that recheck and retain any unresolved conformance failure at the human gate.

Adding the wrapper does not invalidate the result. A later spelling or punctuation fix advances `report_revision`, is disclosed and leaves the count attributed to the audited draft. It preserves every assertion, quote, ID, decision and evidence item. If its effect on meaning is uncertain, treat it as a content change.

Changing findings, gate, coverage or recommendations is a content change, and so is redaction that alters them: recheck within that same allowance or present the revision as unaudited and keep the old count only as history. Never award a new count by host calculation and never silently reuse the old one. Missing artifact proof is withdrawn or stays a limitation; a wording fix cannot supply evidence.
