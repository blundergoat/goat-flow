# Skill Authoring

goat-flow has three authoring surfaces:

| Surface | Use for | Writes files? |
|---|---|---|
| `goat-flow quality candidacy` | Decide what kind of artifact a draft or description should become. | No |
| `goat-flow skill new` | Scaffold a skill or playbook from a description or validate a draft location. | Skills require accepted RED evidence and confirmation; playbooks require confirmation |
| Dashboard `Evaluate skill` | Score pasted/uploaded markdown and get improvement tips. | No |

## Decide First

Use candidacy before drafting when the artifact shape is unclear.

```bash
node --import tsx src/cli/cli.ts quality candidacy "<artifact description>"
node --import tsx src/cli/cli.ts quality candidacy --draft ./draft.md
```

The result recommends one of:

| Recommendation | Meaning |
|---|---|
| `skill` | A first-class workflow, dispatcher, or report skill. |
| `reference` | A reusable playbook, index, or meta reference. |
| `instruction-file` | A short rule for `AGENTS.md` / `CLAUDE.md` style instructions. |
| `learning-loop` | A lesson, footgun, pattern, or decision. |
| `cli-command` | A deterministic one-shot command may be enough. |
| `do-not-create` | Too vague, duplicate, or one-time work. |

Candidacy is deterministic. Borderline LLM-assisted candidacy is intentionally deferred.

## Choose the artifact

Use the smallest durable artifact that fits the evidence:

| Candidate shape | Route to | Evidence required |
|---|---|---|
| First-class workflow with Step 0, modes, blocking gates, or reports | goat-* skill | Repeated cross-task behavior that needs an invocation workflow |
| Tool/capability runbook loaded on demand | `.goat-flow/skill-docs/playbooks/<name>.md` | Availability Check, boundary, workflow, fallback, verification gate |
| Shared doctrine every skill inherits | `.goat-flow/skill-docs/` | Cross-skill invariant plus ADR-023 word-budget headroom |
| Real incident or permanent caution | learning-loop lesson/footgun/pattern/decision | Actual evidence and prevention text |
| Short project rule | instruction file | Hot-path rule that must always be visible |
| Deterministic transform or validation | CLI/check/script | Repeatable operation better enforced by code |
| One-off or speculative advice | no new artifact | No repeated evidence yet |

Before editing shared references or playbooks, check the ADR-023 tier. Always-loaded shared references must stay under 1500 body words; top-level playbooks and progressive topical files must stay under 3000 body words.

Once the artifact is chosen, `.goat-flow/skill-docs/playbooks/writing-agent-facing-instructions.md` guides its body: what earns a line, where each piece sits between in-file steps and disclosed reference, and what to cut when the file reaches its cap.

## Scaffold from a description

For a skill, run the failing scenario before scaffolding and capture the RED
receipt at `.goat-flow/logs/sessions/YYYY-MM-DD-<name>-tdd.md`. Its first RED
iteration must record a concrete `Scenario:` and an `Agent behaviour:` starting
with an explicit failure outcome. Evidence requirements depend on `Skill type:`:

| Skill type | Additional RED evidence |
|---|---|
| `discipline-enforcing` (default when omitted) | Three distinct documented pressure types and a non-placeholder quoted rationalisation. |
| `technique`, `pattern`, or `reference` | A concrete `Control:` naming an already-correct case and its expected unchanged outcome; pressure and rationalisation are not required. |

Use `discipline-enforcing` when testing rule compliance. Unknown types are
rejected. These fields record evidence, not proof of an unobserved trial.
Pure playbook/reference scaffolds remain exempt from the RED gate.

Replace the angle-bracket placeholders before running the command:

```bash
node --import tsx src/cli/cli.ts skill new \
  "<workflow description>" \
  --name "<skill-name>" \
  --red-log ".goat-flow/logs/sessions/YYYY-MM-DD-<skill-name>-tdd.md" \
  --agent codex
```

The command runs candidacy first. A skill recommendation stops without writing
when `--red-log` is absent or invalid. Once the RED receipt passes, or when the
recommendation is a playbook, the command prints the destination and preview and
asks for confirmation. Use `--yes` for non-interactive flows.

Destinations:

| Artifact | Destination |
|---|---|
| Skill with `--agent <id>` | The selected manifest profile's skill directory, such as `.agents/skills/<name>/SKILL.md` for Codex or `.claude/skills/<name>/SKILL.md` for Claude. |
| Skill without `--agent` | `.claude/skills/<name>/SKILL.md` (backward-compatible default). |
| Playbook/reference | `.goat-flow/skill-docs/playbooks/<name>.md` |

The command does not edit `workflow/manifest.json`.

An untouched generated skill is a placeholder, so the command does not show a
numeric quality score after writing it. Human and JSON output cite the accepted
RED receipt and defer scoring until GREEN, REFACTOR, and STAY GREEN have run.

## Validate a draft

```bash
node --import tsx src/cli/cli.ts skill new --draft ./draft.md
```

Draft mode never writes. It runs candidacy, compares the artifact shape to the selected agent profile's skill directory, and prints a move suggestion when the draft belongs somewhere else. For an installed `<name>/SKILL.md`, it derives the artifact name from the parent directory and returns that exact draft's current score in both human and JSON output; a same-name copy for another agent is not substituted. Omitting `--agent` retains the Claude default.

## Interactive mode

```bash
node --import tsx src/cli/cli.ts skill new --interactive \
  --name "<skill-name>" \
  --red-log ".goat-flow/logs/sessions/YYYY-MM-DD-<skill-name>-tdd.md"
```

Interactive mode asks for the description and confirmation; omit `--name` when
the log basename already matches the name you will enter at its prompt. Skill
recommendations use the same `--red-log` gate as description mode.

## Dashboard evaluation

Open the Skills page and click **Evaluate skill**. Paste markdown, upload one file, or drag a small multi-file bundle. The dashboard posts to `POST /api/quality/evaluate`, returns a deterministic score, and renders improvement tips mapped to the metric breakdown.

The modal is read-only. It does not scaffold, move, or save files.

## Authoring checks

After creating or changing a skill, run:

```bash
node --import tsx --test test/unit/skill-quality/*.test.ts
node --import tsx --test test/integration/skill-author.test.ts
node --import tsx --test test/integration/dashboard-server.test.ts
```

For release work, run the full preflight gate.

## Evaluate the image creation playbook

`.goat-flow/skill-docs/playbooks/ai-image-creation.md` changes how an agent directs and reviews images, so judge it by the images, not its text. Run the same briefs with the playbook and without it, or with its previous version when you evaluate an edit.

- Keep the model, output settings, references and attempt budget the same in both runs.
- Give reviewers the original brief and the outputs in random order at the intended size, without saying which run produced which.
- Record two results for each image: whether it meets the brief's mandatory requirements, such as exact text, crop or dimensions, and which image the reviewer prefers. A preferred image can still fail a requirement.
- Judge how well each image fits the brief and holds together in its medium. Allow ties in preference.
- Include briefs that call for gloss, symmetry or neon, so a playbook that overcorrects against them shows up.
- Report results per brief, and note any palette, medium or composition that unrelated briefs converge on.

Result on 2026-11-30: on six briefs, with two runs per arm by Claude Opus 5.5 agents and `gpt-image-2.6-sunburst` at low quality, blind model reviewers preferred the playbook's images on two briefs, the other images on two, and neither on two. Each arm met every mandatory requirement except one playbook image, whose top fifth was not left calm. The comparison showed no measurable advantage. People did not review the images, and no other model or harness was tried.

Second result on 2026-11-30: four harder briefs (a three-cover series, an edit that must keep every pixel outside one quarter, one image for two crops, and a poster with three exact lines), two runs per arm by Claude Sonnet agents, with the same image model and quality. More playbook runs met every requirement on the poster (2 of 2 against 1 of 2), and more of the other arm's runs on the exact edit (1 of 2 against 0 of 2). Both arms met every requirement on the series and the crops; the blind model reviewer preferred the other arm's series and the playbook's crops. The playbook again showed no measurable advantage. Its consistent effects were on process: all eight playbook agents reported that only they had checked their images, against none of the others, and both playbook poster agents added the exact text with ffmpeg rather than having the image model render it. In two exact edits, one from each arm, the agent pasted a patch over the original and reported the rest unchanged without measuring it; measurement found most other pixels shifted by a few levels, which ffmpeg's overlay filter does unless told to work in RGB. There was one model reviewer per brief, and its four-way ranks were read as pairwise wins defined after the runs. The maintainer then rated eight blind pairs, each one playbook run against one other run: the playbook's images won both poster pairs and one exact-edit pair, with the other a tie, and the other arm's won both series pairs and both crop pairs, reversing the model reviewer on the crops.
