---
goat-flow-reference-version: "1.22.0"
---
# Release Notes

Use this when writing a user-facing release announcement: GitHub release body, app-store notes, email, in-app "what's new", or short social copy. For the durable in-repo change ledger, load [`changelog.md`](./changelog.md) first.

> **Illustrative examples below define shape only; they are not incident evidence.**

## Availability Check

This is a discipline reference, not a runnable tool. Load it when:

- Drafting release notes or a release announcement.
- Turning a changelog into user-facing highlights.
- Reviewing release notes before publish.
- Answering "what's new in vX.Y.Z?"

No availability command applies. If the project has draft-shape, link, or version checks, run them; they augment the **Verification Gate** and do not replace it.

## Project Authority

An authoritative project release-note policy controls the chosen surface, voice, structure, and required notices. If no such project standard exists, fall back to this playbook's defaults. Active instructions and the project's authoritative hierarchy still rank higher. Those lower layers must not weaken safety, accepted architecture, verified facts, evidence requirements, or verification gates.

Past releases are not a written standard. Use this playbook's format even when earlier notes look different.

## Prose Routing

This playbook owns audience, evidence selection, output surface, and release-note shape. Set those here, then apply [`writing-human-facing-prose.md`](./writing-human-facing-prose.md) as the core prose pass.

Load [`writing-diagnostics.md`](./writing-diagnostics.md) only when a document-level assembly defect or a sentence-level reader cost remains. If both apply, repair structure first. Diagnostics may refine admitted prose but never add or remove release facts, change version attribution, or expand the write scope.

## Intent

You are a coding agent producing or reviewing a release artifact. Your job is to turn verified changelog evidence into the shortest useful user-facing release notes.

A reader opens release notes to decide: should I upgrade, what matters to me, and what might break? They may never read the changelog.

## Audience Gate

The primary reader is the person who uses, calls, operates, or upgrades the shipped product. Select the interface they actually touch: CLI, API, library, service, runtime, installer, configuration, or UI. Do not invent a UI or consumer workflow for a library, command, or operator surface.

Include a change only when that reader receives or experiences it. Let them find the affected surface, consequence, risk, and required action in one scan. Internal-only work is excluded unless it changes user behaviour or release safety.

Preserve exact public flags, config keys, versions, errors, measurements, and migration commands. Audience selection changes framing and depth, never the verified facts.

## Output Provenance

Release notes are derived, not invented:

```text
diff -> changelog -> release notes -> shorter surfaces
```

Rules:

- A changed surface can prove the ledger is incomplete; use it to correct the changelog, not to bypass it.
- If that correction is within the approved write scope, make it first. If it is outside the approved write scope, stop publication, report the ledger gap, and request scope expansion.
- Every release-note claim must trace to the corrected changelog. When the project keeps no changelog, trace it to the release diff and its pull requests, and do not create one unless asked.
- If release notes and changelog conflict, resolve the fact against verified release evidence and correct the changelog before drafting the notes.
- Do not summarize from memory.
- Take commands and upgrade steps from the changelog, upgrade guide, or docs at the release ref.
- Keep the platform or condition that limits a measurement. When the changelog splits a gain between several causes, do not credit one of them with all of it.
- Record the release version, evidence baseline, and requested output surface in working evidence; the published copy need not narrate that process.
- Derive shorter variants from the verified full notes so email, in-app, and social outputs share provenance.

Follow [Changelog → Source Order](./changelog.md#source-order) for the release comparison and supporting evidence.

## Selection Rules

- Start with the release's biggest user-facing additions. Scan the changelog by area: an area with many entries needs a highlight, or a reason in working evidence for leaving it out.
- Lead with the change a stranger would care about.
- Group by user benefit, not commit, file, or category.
- Include all breaking changes, even if the short surface has room for little else.
- Skip refactors, tests, CI, dependency bumps, and internal cleanup unless users see the result.

## GitHub Release Format

If the user does not name a surface, write a GitHub release body in this format. Use these headings in this order, and leave out a part that has nothing to say. Put topics in bold labels under these headings instead of adding headings for one release.

````markdown
# <project> v<version>

<D Month YYYY>

**Before you upgrade:** <what would go wrong, and what to do first>.

## Highlights

- **<What got better>** - <What the reader can now see or do>.

## Breaking changes

- **<What changed>** - <Effect on the reader>. <What to do>.

## Other notable changes

- **<Topic>** - <Detail, limit or smaller change>.

## Upgrade

<Requirements and what to back up, if any>

```bash
<install or upgrade command>
<command that shows the result>
```

- **<Reader's situation>?** <What to do>.
- **Need to go back?** <Rollback command or guide>.

[Upgrade guide](<URL at the release tag>) · [Full changelog](<URL at the release tag>)
````

- **Title:** the project name and the version as tagged. Highlights carry the themes, so do not list them here.
- **Before you upgrade:** one or two sentences, only when upgrading without acting first would lose work, stop a run, or invalidate saved data such as a baseline.
- **Other notable changes:** the flags, limits, caveats, and measurements behind the highlights, then smaller changes readers will notice. Keep one topic per bullet and use as many short sentences as its facts need. Say plainly what is still unverified.
- **Tense:** write the notes as they will read after publication. Leave out "once it is available" and "coming soon".
- **Links:** use full URLs at the release tag. Do not link to a heading in the same notes: GitHub release pages give headings no anchors, so the link does nothing. Write "See **Upgrade** below" instead.

## Highlights Format

Write 3-10 highlights. Use fewer only when the release has fewer than three changes its readers would notice. Each highlight is one flat bullet on one line: a bold label, a spaced hyphen, then one sentence. Illustrative shape:

```markdown
- **Faster first scans** - On Linux, a large project now scans in 3 seconds instead of 14.
- **Clearer test results** - See which tests ran, which were cancelled and what you still need to check.
- **Fewer interruptions** - Your build can finish with a warning after every required check passes.
- **Safer upgrades** - Preview every file the upgrade will replace before you approve it.
```

- **Label:** name what got better for the reader in two to five words. A command, file or feature name alone does not say that, and neither does "Refactoring", "Various fixes" or "Code quality".
- **Sentence:** say what the reader can now see or do, or what the product now does for them.
- **Length:** keep the whole bullet to 130 visible characters. Count the label, but not Markdown markers or link targets. That fits one line on a desktop GitHub release page. Do not wrap the text yourself, because the page shows every line break.
- **Detail:** the highlight must be true when read alone. Put its flags, caveats, and steps in a later section, and check that they arrived there. Never nest bullets under it.
- **Breaking changes:** a highlight never replaces the breaking-change entry.

## Breaking Changes

List every change that the changelog or upgrade guide marks as breaking. When the project keeps no changelog, look for them in the release diff and its pull requests. The section comes straight after Highlights. When a break needs action before the upgrade, also name it in **Before you upgrade**. For each one:

1. Lead with user impact.
2. Show before/after command, config, or code when useful.
3. State the steps or commands. Give a duration only when someone measured it.
4. Link to migration tooling or docs.
5. Reference prior deprecation if there was one.

A limit of a feature that is new in this release breaks nothing. Put it under Other notable changes.

If an unmarked change can fail a run that used to pass, state its exit code or error in the notes and report the missing marker as a ledger gap.

If the changelog has `BREAKING:` and release notes omit it, the notes are unsafe to publish.

## Upgrade Steps

1. Open with one line for requirements and anything to back up, then the commands most readers need, ready to paste.
2. Follow with one bullet per special case. Start each with the reader's situation as a bold question, such as `**Have a baseline?**`, so everyone else can skip it.
3. Put a warning that could lose work or stop the upgrade in **Before you upgrade**. Do not stack warnings above the command.
4. End with `**Need to go back?**` and the rollback command or guide. If going back is unsupported, say so.

## Draft Check

Run this on a GitHub release draft and fix each line it prints. Put the draft's path on the last line. A highlight count below three is correct only for a small release. When a written project standard sets other headings, ignore the heading lines.

```bash
awk '
function flag(message) { print FILENAME ":" FNR " " message; bad = 1 }
BEGIN {
  total = split("Highlights|Breaking changes|Other notable changes|Upgrade", names, "|")
  for (i = 1; i <= total; i++) rank[names[i]] = i
}
{ sub(/\r$/, "") }
/^[[:space:]]*```/ { fence = !fence; next }
fence { next }
/\]\(#/ { flag("links to a heading, which does nothing on a release page") }
tolower($0) ~ /once ([^ ]+ )?(is )?(available|published)|coming soon/ { flag("reads as if the release is not out yet") }
/^## / {
  name = substr($0, 4)
  sub(/[[:space:]]+$/, "", name)
  seen[name] = 1
  if (!(name in rank)) flag("heading is not in the format: " name)
  else if (rank[name] <= last) flag("heading is out of order: " name)
  else last = rank[name]
  next
}
name != "Highlights" { next }
/^[[:space:]]+[-*+] / { flag("nested bullet"); next }
/^[-*+] / {
  count++
  line = $0
  if (line !~ /^- \*\*[^*]+\*\* - [^ ]/) flag("needs \"- **Label** - Sentence\"")
  sub(/^[-*+] /, "", line)
  gsub(/\]\([^)]*\)/, "]", line)
  gsub(/\]\[[^]]*\]/, "]", line)
  gsub(/[][*`]/, "", line)
  if (length(line) > 130) flag(length(line) " characters")
  next
}
/[^[:space:]]/ { flag("not a one-line highlight") }
END {
  if (!seen["Highlights"]) { print FILENAME " has no ## Highlights"; bad = 1 }
  if (!seen["Upgrade"]) { print FILENAME " has no ## Upgrade"; bad = 1 }
  if (count < 3 || count > 10) { print FILENAME " has " count + 0 " highlights"; bad = 1 }
  exit bad
}
' release-notes.md
```

The check covers format, not facts. Then compare the draft with its sources in both directions:

- **Draft to source:** every command, flag, identifier, number, and link target appears in the changelog, upgrade guide, or docs at the release ref, or in the release diff when the project keeps no changelog.
- **Source to draft:** every user-facing item left out was left out on purpose. When rewriting published notes, list the commands and identifiers that disappeared and restore any the reader still needs.

## Writing Rules

- For each selected change, lead with effect, then consequence, then required action when one exists. Add mechanism only when it helps trust or action.
- Use plain English and short sentences, with one idea per sentence.
- Say "Fixed duplicate search results", not "Refactored search reconciliation".
- Say "Search results now load 3x faster", not "Improved performance".
- Name a visible regression or limitation plainly; do not hide it behind a positive theme.
- Do not use "excited to announce", "game-changing", "powerful", or other launch-copy.
- Do not name internal classes, files, or subsystems for end-user surfaces.
- Do not add acknowledgements that do not help the reader decide or act.
- Format `@`-prefixed package names, decorators, and doc tags as code because a bare `@name` can link to a GitHub account and notify it in issues, pull requests, and comments.

Bad: "Refactored auth middleware." Good: "**Smoother sign-in** - Stay logged in when you move between app subdomains."

## Surface Rules

| Surface | Default shape |
|---|---|
| GitHub release | **GitHub Release Format** |
| App or in-app | Headline plus 1-3 bullets |
| Email | 3-5 bullets plus link |
| Social | One headline plus link |
| Blog | Only when asked |

Tailor depth, not facts. Short surfaces may omit secondary changes, but must not hide breaking changes or contradict the full notes.

## Length Fallback

The requested release surface and the project's written standard own length. **GitHub Release Format** and **Highlights Format** own a GitHub release body. When the project or release surface owns no different shape, use one physical line and 150 characters as a fallback for an ordinary bullet. Short surfaces may reduce selection, but they may not distort a selected fact.

Cut launch-copy, repeated changelog detail, and internal mechanism first. Never generalise an exact public flag, config key, version, error, measurement, migration command, visible regression, or caveat to meet the fallback. Breaking impact and required action may use a second line or dedicated section.

A draft that loses half its words without losing a fact was too verbose. That is a diagnosis after the cut, not a target: the drafting agent is the only reader who can see the original, so the binding limits are the format sections and this fallback.

## Verification Gate

Before publishing:

1. Every claim traces to the corrected changelog, or to the release diff when the project keeps none, and working evidence names the version, baseline, and surface.
2. The Audience Gate identifies the real product reader and interface; no internal-only item or jargon slipped through.
3. The biggest user-facing additions have highlights, and each highlight's flags, limits, and caveats appear in a later section.
4. Every breaking change appears straight after Highlights, with its impact and action.
5. Measurements keep their platform, condition, and cause. No benefit is claimed without evidence.
6. Upgrade commands were checked against their source and can be pasted as written. The way back is stated.
7. The Draft Check ran on a GitHub release draft, and nothing remains except a low count for a small release.
8. The draft was compared with its sources in both directions.
9. Version, date, and install/update location are present in the copy or authoritative publication metadata.
10. Multi-surface variants do not contradict each other.
11. A reader can decide whether to upgrade without reading commit history.

## Troubleshooting

- **Thin changelog:** follow **Output Provenance**; correct it when in scope, otherwise stop publication and report the ledger gap.
- **Too long:** cut wrapper prose, duplicate context, and internal mechanism first. Then move detail that needs no reader action to the changelog.
- **Too many highlights:** merge changes with the same benefit, then move the rest to Other notable changes.
- **Different headline requested:** use user impact, not internal implementation framing.

## Related References

- [`changelog.md`](./changelog.md) - source-of-truth release ledger.
- [`writing-human-facing-prose.md`](./writing-human-facing-prose.md) - core correctness and diagnostic routing after audience and selection are settled.
- [`writing-fidelity-audit.md`](./writing-fidelity-audit.md) - source-visible meaning review for substantive recomposition or derivation with distinct claims, or unresolved fidelity.
- [`writing-diagnostics.md`](./writing-diagnostics.md) - optional diagnosis of document and sentence problems.
- Project's prior release announcements - match product terms and voice, not structure.
- Project instruction files (`CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`) may declare release-note policy.
