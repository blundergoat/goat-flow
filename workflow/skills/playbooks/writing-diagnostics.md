---
goat-flow-reference-version: "1.22.0"
---
# Writing Diagnostics

Load this after `writing-human-facing-prose.md` finds a document-level assembly defect or a sentence-level reader cost. It diagnoses the writing without guessing who wrote it, and it never authorizes a broad rewrite.

## Availability Check

This is a documentary discipline, not a runnable tool. Confirm the draft is an in-scope human-read surface and that the core correctness pass is complete.

## Project Authority

Project-documented prose policy governs voice, terminology, shape, and punctuation. When no designated project standard exists, use this playbook's defaults. Explicit current instructions and the authoritative project hierarchy remain controlling. Project policy and generic defaults cannot override safety, accepted architecture, verified facts, evidence requirements, or verification gates.

## Intent

Make the smallest edit that lowers a concrete reader cost. Preserve distinct facts, voice, social meaning, exact public detail, and intentionally parallel controls. A template-like appearance is not a cost by itself.

## Diagnostic Route

Repair structure before sentences, so you do not polish text you later remove.

1. **Map the document, unless only sentences need work.** Read it as a whole and give each section or list item its unique job. Mark facts that appear more than once, late additions that bypass the established order, entries carrying several unrelated claims, and sequences whose chronology hides cause. If the map is sound, leave the structure alone.
2. **Name the reader cost before editing a sentence.** Use one primary code: `DELAY` defers its claim, `ACTOR` wrong subject, `KNOWN` the reader already knows it, `OPAQUE` a label the reader cannot decode, `INFLATE` unsupported significance, `HIDDEN-RISK` an obscured regression, `RESIDUE` drafting scaffolding, or `CADENCE` repetition that obscures priority.
3. **Edit from verified meaning.** Read the sentence with its neighbours. A local rewrite is wrong if it breaks a qualification, separates cause from consequence, or changes how a statement about someone's work lands.

Use a component as the actor when the component performs the action. Name a person or team only when responsibility is relevant and evidenced. Do not turn a system behaviour into a claim about what people chose, believed, or intended. Passive voice is valid when the actor is unknown, irrelevant, or deliberately withheld.

## Structure

Preserve required schemas, project conventions, reader-facing categories, and facts before consolidating.

**Duplicate representation.** The same content appears as prose, then a table, then bullets. Keep the representation that best serves comparison, sequence, or explanation; preserve any unique fact from the others. Prose beside a table is a duplicate when it re-lists the rows, not when it states the pattern and the magnitude that interprets it; keep in prose the numbers that change the claim, that the reader acts on, or that no table holds.

**Append seam.** A late paragraph or bullet repeats an earlier topic because it was added where the writer stopped rather than where the reader expects it. Merge it with its owner or move it beside the premise it qualifies.

**Compound entries.** One bullet contains several independent behaviours, risks, or actions. Split it only when each part deserves separate scanning, classification, or ownership. Do not split a causal unit merely to shorten it. The inverse is a fragmented argument: items that only read in sequence, with their connectives removed (`Because`, `Which`), rejoin as prose.

**Parallel lists.** Items at one level must represent the same kind of thing. Separate actions from evidence, benefits from constraints, or symptoms from causes when mixing them makes comparison false.

**Causal prose.** Put the observed behaviour before its consequence and the required action after the reason for it. Keep a dependency or qualification next to the claim it changes.

**Padded triads.** Three adjacent headings or bullets may be one real distinction plus two restatements. Keep every independently useful fact; remove only members whose deletion changes no decision or action.

**Process bleed.** Write verified facts in the reader's order rather than narrating the drafting session. Keep chronology only when the sequence explains a cause or constraint. Inspection order is not automatically product behaviour.

**Repeated templates.** Catalogue-shaped repetition is exempt when the repeated option-and-tradeoff shape improves scanning. Repetition is defective only when it hides priority, causality, or a missing distinction.

**Reference labels.** A bold label is useful when the sentence adds information the label cannot carry. Reference-list labels remain valid; remove a line only when the label and body are genuine restatements.

## Register

Choose register from the artifact, actual reader, and supplied voice. Neutral and conventional are valid voices; do not decorate them for distinctiveness.

- Documentation and decisions stay plain about ownership, evidence, and uncertainty.
- Reports and reviews retain necessary terminology, hedging, citations, and causal relationships.
- Release and changelog prose follows its surface owner's audience and fact-selection gates.
- Replies to people receive only the permission `writing-human-facing-prose.md` defines.

Ask what the reader already knows from the surrounding artifact, product surface, and request. If the reader already knows a term or premise, do not define it again. If the knowledge is uncertain, preserve the explanation or verify the audience before cutting it.

## Sentence Patterns

These patterns diagnose reader cost, not authorship. A found phrase is only a candidate. Edit when its actual use imposes the named cost, and rewrite from verified meaning rather than synonym substitution.

**Assistant voice.** Remove chat scaffolding from documents: `Here's how I'd think about it`, `Let me walk you through`, or `In conclusion` before a restatement. In a real reply, those phrases may carry useful social meaning and are not automatic defects.

**Announcing before doing.** A sentence that merely promises the next sentence can usually go. Keep orientation that supplies scope, risk, or navigation the heading does not.

**Significance inflation.** Replace unsupported importance, confidence, or celebration with the behaviour and consequence. A verified measurement or explicit user reaction may support emphasis; the shape alone does not.

**Authority frames.** Phrases such as `the real question` or `what really matters` add cost when the sentence would make the same claim without them. Keep a frame that distinguishes the current question from a plausible competing one.

**Uniform positivity.** State a visible regression, limitation, or unresolved risk plainly. Do not add reassurance merely to make every paragraph resolve upward.

**Canonical terminology.** Use one noun per technical referent. Repeat it or use an unambiguous pronoun instead of rotating among near-synonyms.

**Opaque terms.** A label, acronym, or ID the artifact never establishes costs the reader a lookup the author did not need. Establish it once where it first matters, or use the plain name when the label carries nothing the reader acts on. The fix for `OPAQUE` must not create `KNOWN`.

**Cadence.** The same opening three words across three or more sibling items locates a `CADENCE` candidate. Confirm the shape has become a template, then vary the repeats; identical grammar stays correct when the units are genuinely parallel.

**Residue.** Remove leaked scaffolding, shipped placeholders, tracking parameters on pasted links, broken Markdown, and broken dash spacing. Re-read the repaired sentence so deletion does not weld neighbouring words together.

## Guards Against Misapplication

**Tables and code are intentionally parallel.** Do not vary a row, schema example, or command merely to make it feel less mechanical.

**Plan uniformity is control grammar.** Status fields, task and proof checklists, exit criteria, and repeated gates are execution interfaces. Do not consolidate away required control repetition.

**History can be causal evidence.** Preserve chronology in incident reports, migrations, decisions, and release history when order establishes responsibility, compatibility, or why a constraint exists.

**Ordinary writing habits are not defects.** Conjunction openers, clean grammar, understatement, short sentences, long sentences, and mixed casual and formal register can all be appropriate. Diagnose the cost in context.

**Counts do not decide.** AI-density, banned-word, and rhythm counts are suspicion signals only. They never diagnose a defect, authorize an edit, or produce a pass/fail result. Use a count to locate a passage, then read it.

**Punctuation carries meaning.** Unless project policy differs, replace an em dash with a spaced hyphen (` - `), never a semicolon. Limit this to writable sentences already being edited or explicitly targeted for punctuation cleanup. Preserve quotations, code, approved titles, protected text and untouched history. A semicolon, fragment, or repeated sentence length is not independently a defect.

## Quick Tests

If you changed the structure:

1. **One-job map.** Can each section or item state its unique reader job in one phrase?
2. **Deletion test.** Would removing this representation lose a distinct fact, comparison, risk, or action?
3. **Append test.** Does the ending introduce a topic whose owner appeared earlier?
4. **Causality test.** Can the reader distinguish what happened, why it matters, and what to do next?

For each edited sentence:

1. **Read it aloud.** Mark the place where meaning or breath fails, not every long sentence.
2. **Feelings check.** If the sentence tells the reader how to feel about a fact, state the fact unless the reaction is sourced.
3. **Actor check.** Can the named subject perform the verb, and is human responsibility evidenced?
4. **Knowledge check.** Does the explanation answer a likely question, and can the reader decode every label?

## Worked Examples

**Illustrative examples (not evidence of real documents or releases).**

- Append seam: a final "Authentication" bullet moves into the earlier authentication section instead of creating a second owner.
- Compound entry: one bullet about a new flag and an unrelated timeout fix becomes two entries because they have different affected users and release categories.
- Significance inflation. The source facts are one retry on storage timeout, and a kept draft plus the unwritten filename on failure. Without those facts, ask what changed.
  - Before: `This important update improves reliability, ensuring teams can confidently export their work.`
  - After: `The exporter retries once after a storage timeout. If the retry fails, it preserves the draft and names the unwritten file.`

## Verification Gate

1. The core correctness pass and Scope Gate came first.
2. Every edit names a concrete reader cost and preserves verified meaning, unique facts, qualifications, chronology, voice, uncertainty, and public identifiers.
3. Actors can perform their verbs; people or teams appear only when responsibility is relevant and evidenced.
4. Tables, schemas, catalogues, and plan controls keep useful parallelism. Quotations, code, social meaning, and strong incumbent prose stay protected.
5. No count became a verdict.
6. The Quick Tests ran on the result. Once the diagnosed costs are gone, stop.

## Related References

- `writing-human-facing-prose.md` - required core correctness, scope, and routing owner.
- `changelog.md` and `release-notes.md` - release-surface audience and output owners.
