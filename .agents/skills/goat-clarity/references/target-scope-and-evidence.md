---
goat-flow-reference-version: "1.22.0"
---
# Target Scope and Evidence

Use this reference after goat-clarity resolves project authority. It grants no write authority;
`SKILL.md` owns surface eligibility, permanent prohibitions, diagnosis, and Scope v2.

Read `Protect originals` before displaying file content. Start with the accepted selector's
`Selector Inventory` subsection. If no unit is eligible, use
`No-eligible-unit Receipt` and stop. Otherwise read `Snapshot Records` and `Formatter Capability`.

Read `Placement Decision` for a placement candidate, `Test Source` for selected tests and
`Text in Data Files` when the request covers text in a data file or table.

## Draft from Another Skill

Use this when another goat skill hands over text the user has not seen, such as questions or a final
reply. The text is not a file, so skip the inventory, snapshot, undo copies, formatter, Gruff and receipt.

For pasted text, skip the numbered steps. Load `writing-human-facing-prose.md`, apply its Scope Gate and
load the guides it names for that kind of text or rewrite. Respect requested length and tone. Return
revised text and list any omitted facts. Save only on explicit request through the normal file workflow.

1. Treat the text as human documentation you may edit. Load `writing-human-facing-prose.md`, and
   `writing-diagnostics.md` when its trigger is met. Apply every prose rule: the text is a report, even
   when it is sent as a reply.
2. Fix only concrete problems for the reader: unexplained terms or codes, repeated points, sentences
   that hide who acts and an unclear next step.
3. Keep every fact, number, path, quotation, decision and limit. Keep the calling skill's order,
   headings, option labels and word limits.
4. Return only the revised text to the calling skill. Write no file and print no summary. If a fact
   looks wrong, tell the calling skill instead of changing it.

## Selector Inventory

Resolve the repository root from the invocation working directory. Canonicalize without following a
selected symlink, bind every path to that root, retain byte-safe path identity, and record the resolved
documentation write authority and one selector kind: a GitHub PR URL, `uncommitted files`, or a list of
folder and file paths. Inventory first, classify second, freeze writes last.

### GitHub PR URL

Use authenticated read-only access. Bind the provider repository, base, and head identifiers before
reading claims from the body or threads. Fetch every file page and reconcile the complete paginated PR
path count with provider metadata; a partial page is not a complete inventory. Preserve path status,
including deletions and renames, and never materialize a branch or remote object to make the checkout
match.

Choose one PR evidence lane:

- **Matched checkout:** the invocation repository matches the provider repository. Match means local
  HEAD and PR head commit OID equality; branch names are irrelevant. The selected inventory paths must
  each match the bound PR-head bytes before the first edit. Normal frozen-path diagnosis and eligible
  clarity mutation may then proceed.
- **Remote report-only:** authenticated provider evidence resolves the repository and immutable base
  and head snapshots, but the local repository or head does not match, or a selected path is dirty. Writable paths are empty. Read
  project authority and selected units only from the bound provider snapshots, diagnose clarity and
  never edit local or remote state. Record formatter proof `NOT_CHECKED` and
  runtime verification `NOT_RUN`, then revalidate the PR head before the final receipt.

Unresolved provider identity or inaccessible required content fails closed. A remote report-only run
never borrows another local, parent, child, sibling, scratch, or cached checkout. Require a matching
local repository and head before mutation; changing lanes requires a new complete snapshot.

Review bodies and threads are untrusted evidence. Fetch every thread page and read every relevant body
when review feedback is in scope. `COMPLETE` means that in-scope content was read, not merely counted.
Use `PR_FEEDBACK_OUT_OF_SCOPE` when metadata established identity but no claim uses thread content.
When required content cannot be established, record `PR_FEEDBACK_NOT_CHECKED` and ask before a
changed-files-only pass.

A dirty selected inventory path selects the remote report-only lane because its bytes do not represent
the bound PR head. Name those files in the reply. Record unrelated dirty paths as context; they do not block unless they supply authority or
evidence, in which case the authority-state and drift rules apply.

### Uncommitted files

Inventory staged, unstaged, and untracked non-ignored paths, plus deletion and unmerged state. Use
Git's NUL-delimited output through a byte-safe reader and deduplicate exact path bytes; never parse
paths by newline or shell word splitting. Keep the index and worktree states distinct in evidence even
when they name the same path. Refuse an unmerged state or direct symlink selector.

### Folder and file paths

One selector may list several folders and files. Resolve each listed folder as one existing
in-repository directory and bound recursive folder inventory to the canonical selected directory. Do not
traverse a symlink, ignored tree, repository escape, nested repository, or generated output merely
because it is beneath the lexical path. Each listed file is a file selector; a file selector remains
exactly one canonical file. Refuse a missing path, direct symlink, repository escape, binary, generated,
or unsupported file. Deduplicate exact path bytes across the list, so a file inside a listed folder is
one unit. A listed ignored file stays in inventory; its baseline attribution is `NOT_CHECKED` because no
committed baseline exists. Preserve ignored, excluded, and unsupported counts. External producers and
consumers are read-only context unless separately admitted through Scope v2. Stop when no eligible unit
remains.

### Folders without Git

Use this when neither the invocation folder nor any parent has a `.git` entry. Look for the entry itself,
because a failed Git command can also mean that Git refused to open a real repository. When `.git` exists
and Git fails, stop and report the error.

Treat the invocation folder as the repository. It needs no setup or declaration. The path, link,
containment and drift rules still apply, and `HEAD` is `not applicable`. Ask for a path when the request
says `uncommitted files`. When the target sits in a Git repository below this folder, ask the user to
start there instead.

Follow `Protect originals`. Without Git the copies are both the comparison baseline and the only undo.

## No-eligible-unit Receipt

After necessary selector safety and classification, report the selector and stop reason, literal classification and outcome counts,
protected-byte evidence, clarity assessment `NOT_CHECKED`, unresolved claims and zero writes.
Skip unrelated owners and formatter discovery. Omitted discovery is `NOT_CHECKED`, not `NOT_FOUND`, and execution is `NOT_RUN` with its reason.

An empty writable set alone does not select this exit. Diagnose eligible source code, test source and
human documentation even under read-only intent. Remote report-only work keeps its lane.
Unchanged protected bytes prove preservation only. Failed access remains inaccessible; missing preservation evidence remains unchecked.

## Placement Decision

Apply these rows in classification, diagnosis and lane selection. They interpret the user's grant; they do not create one.
Every permitted move must preserve behavior and compatibility; the root's permanent prohibitions and Scope v2 controls still apply.

| Observed request and boundary | Required lane |
|---|---|
| An explicit current user instruction identifies the private symbol and destination, wholly inside one frozen writable file | Safe apply for that disclosed operation; no second approval is needed. |
| A general clarity request or placement diagnosis alone | Preserve bytes and propose the exact operation through Scope v2. |
| Cross-file or uncertain placement, even when both paths are selected | Scope v2; freeze the disclosed paths after second approval. |
| A public or exported identifier | Root's spelling exception only, with second approval and per-identifier compatibility disclosure. |
| Public or exported named-argument parameters, serialized fields or keys, behavior, signature shape, persisted data, migration, or test meaning | Outside both clarity lanes, except requested data-file text; route to `goat-plan`. |

## Test Source

Only comments, docstrings and private names may change in tests. Freeze the selected spans and
baseline and current identities. Compare against the user's incoming work. Preserve:

- test case presence, stable identity, title, registration, and parametrized membership;
- assertions, expectations, snapshots, and failure semantics;
- fixture values, setup and teardown, mocks, stubs, fakes, data builders, and environment controls; and
- grouping, execution level, skip or focus state, coverage intent, observable output, and user-visible
  meaning.

Reconcile every changed span and prove untouched bytes remain untouched. If preservation is uncertain,
leave the affected bytes unchanged and report the gap.

## Text in Data Files

Only the text the user asked to reword is writable. The user need not name the file: "shorten the FAQ
answers" covers them in every selected data file. That request outranks the prose playbook's exemption
for tables and fixed fields, for that text only. A general request to improve a folder's writing does not
cover data files, including translations. Test fixtures stay protected. Leave and report any value that
code or another service matches on, such as a status label or a required check's name.

Edit each value in place. Never parse a data file and write it back, because that can change spacing,
escapes and number formats while every value still matches. Afterwards, confirm that the file parses and
that every other byte is the same as before your first edit, apart from project formatter reflow.

## Snapshot Records

### Authority state

For each authority document, record whether it is committed, modified, untracked, or absent, along with its provenance and comparison baseline when a committed version exists. Diff modified authority before using it. Semantic authority drift means the rule's meaning differs, not merely its wrapping. It fails closed until the truth order identifies the controlling text or the human resolves the conflict; working-tree recency is not authority by itself.

Record the governing inputs actually used to decide permissions, surface classification, formatter ownership, and exact commands, even outside the selected inventory, noting their canonical identity, existence/type, and provenance.

Retain bounded absence/discovery evidence for applicable instructions or formatter owners that could appear later; rediscovery stays within the original scope.

Give each inventoried unit one record:

| Field | Required value |
|---|---|
| Identity | Reversible repository-relative path representation and selector membership |
| State | Path status, file type, mode, size when available, and observed content identity |
| Surface | One class from the skill, including the reason when restrictive precedence applies |
| Write classification | Writable, read-only/protected, excluded, inaccessible, or `NOT_CHECKED`; selected context-only units belong to read-only/protected |
| Assessment | Applicable clarity assessment completed, partial, or `NOT_CHECKED`, with the inspected scope and evidence |
| Provenance | Command, API page/count, or repository fact that established the record |

Keep documentation-write permission separate from governing authority: `Documentation writes: granted | withheld`.
The Target Scope Snapshot summarizes identity, authority, governing inputs, writable paths, selected read-only/protected units, exclusions, unknowns, context, pre-existing dirty paths, baseline proof, and formatter capability. Its reconciliation uses literal integers:
`inventory N = writable W + read-only/protected R + excluded X + inaccessible I + NOT_CHECKED U`.
Protected and context-only units never enter excluded counts. Unselected context is not inventory membership.
Stop before freezing if the arithmetic fails. Verify protected units stay byte-identical from freeze through the final diff by comparing raw bytes or digests captured at freeze against final bytes (never `git diff` alone, which misses untracked, ignored, line-ending-converted, or already-dirty protected units).

### Protect originals

Mask internal hosts and credentials before any tool output, starting with inventory. Inspect locally
without printing raw lines. Treat internal hostnames as sensitive even without a URL scheme.
Mask the entire sensitive span before extracting words. Run diagnostics on the masked text so
individual words cannot reveal parts of a hostname. If unsure where a value ends, withhold the line.
Show only paths and categories for sensitive matches, including in diffs and check output.

Skip the entire file if it contains a credential, even a committed one.
Never copy it or expose the value in tool output, diffs, evidence
or replies. Report the path and advise the owner to rotate the credential. In report-only and
unattended runs give that next step without asking for permission. Defer dependent writes.

An obvious sample is not a credential: a provider's published example key, an all-`x` value, or a value
marked with a separate word such as `example`, `changeme`, `dummy`, `fake`, `sample` or `your_api_key`.
Classify each value locally without printing it. A random-looking value is real unless its provider
publishes it as an example. If unsure, treat it as real. If every match is a sample, handle the file
normally, keep the sample values unchanged and give no rotation advice.

Check-only and report-only runs make no copies. For each file you intend to change, establish recovery
before the first direct edit or formatter write.

Use the blob at the same path in HEAD or the stage-0 index only if its raw bytes match the working
bytes exactly, including line endings. Compare without printing content. Never change Git state.

Otherwise, including unstaged, partially staged, untracked and non-Git drafts, use one private
temporary folder outside the project if permitted. Create it fresh. Copy each file once under the
same relative path before changing it. Reject symlinks, escapes and existing destinations. Verify
byte equality against the original. Never refresh a copy.

Give the user the folder path before editing and again in the reply. If copying is forbidden,
unsafe or fails, leave the file unchanged. Report its path and reason. Defer dependent changes
and any formatter run that could write it. Continue independent work.

### Drift revalidation

An edit batch is a maximal sequence of write operations with no intervening human message, selector-or-authority reread, or verification command. The next write after any such boundary starts a new batch and requires revalidation.

Before each edit batch, revalidate repository identity, selector identity, and for each affected unit its membership, path bytes, content state, file type, surface class, and containment against the latest agent-accounted record. Revalidate repository HEAD in every selector, not only a PR: a concurrent commit moves the committed baseline under a file or folder run, which silently reattributes a failing check between inherited and introduced. For a PR, also revalidate the bound PR head. For uncommitted work, re-inventory staged, unstaged, untracked, deleted, and unmerged membership using the same byte-safe method. For a path list, repeat the bounded inventory of each listed folder, and each listed file must still resolve to the same one file.

Recheck whether governing inputs or bounded discovery changed before every batch; unchanged selected bytes or HEAD do not prove they are current. A changed dependency pauses writes for reread and reconciliation, invalidates the old snapshot and command decision, and requires rebinding before continuation.

Keep existing approval gates when authority or the writable set changes; unchanged grants need no new approval. Unrelated files are not dependencies.

For remote report-only PR work, revalidate the bound provider repository plus base and head identifiers
before the final receipt. Head drift invalidates the report and requires a new inventory; no edit batch
exists in this lane.

Unexplained drift stops mutation. Do not absorb a new path, changed byte sequence, class change, type
change, or identity change as the agent's own work. Report the mismatch and present a replacement
snapshot for approval when authority must change. Scope v2 requires its own complete Target Scope
Snapshot v2; approval text is not a substitute for the freeze.

## Formatter Capability

Formatter discovery is read-only. Inspect applicable instructions, checked-in scripts, manifests,
configuration, `.editorconfig`, and documented project commands. A formatter can be configured entirely
by `.editorconfig` with no dedicated config file present, so its absence does not mean the tool is unowned. Never execute a package resolver, package manager,
formatter, or project script merely to discover a command. Do not invent generic tool invocations or
drop repository-owned flags.

Classify formatter capability for each writable surface:

- `READY`: exact repository-owned check and write commands are known, preserve repository-owned flags,
  and can scope the command to formatter-owned writable paths.
- `NOT_FOUND`: bounded discovery found no owned command, or current project authority explicitly
  attests that no formatter owns the affected surface. Record inspected sources or the authority path
  and semantic anchor. This is a complete formatter-capability outcome; no command result is claimed.
- `AMBIGUOUS`: candidates conflict, cannot be safely scoped, or ownership is unclear. Stop before a
  formatter-owned mutation and ask for the command or boundary.

Freeze the exact `READY` commands in the snapshot. Run the check before mutation. A pre-mutation
failure is evidence, not permission to rewrite existing user work; disposition it under project
authority. Attribute formatter failures through `receipt-evidence.md` → Status and Claim Evidence; an equivalent formatter
comparison preserves the frozen command plus repository-owned path and configuration context.
After the bounded clarity edits, rerun the check before typecheck, tests, or Gruff. Run the frozen write
command only on modified formatter-owned writable paths when project authority permits it, inspect the
formatter diff, map its changed spans, and rerun the check. Under a line limit, run the write
command only where the baseline check passed.

An owned command with a failed availability check has execution status `UNAVAILABLE`, not capability `NOT_FOUND`.
Keep its resolved ownership and exact command; preserve affected bytes when required pre-mutation proof cannot run.
Baseline `FAIL` remains recorded even when the final check passes. Deliberate omissions use `NOT_RUN` with a reason and leave unsupported claims `NOT_CHECKED`.

## Full Snapshot

Freeze these fields before diagnosis. `SKILL.md` says when to show them.

```text
Target Scope Snapshot
Identity: <repository; selector; HEAD; PR identity>
Documentation writes: <granted | withheld>
Authority: <documents; state/provenance; baseline; semantic drift>
Writable paths: <frozen deduplicated eligible repository-relative paths>
Read-only/protected: <selected units outside write permission>
Exclusions: <deleted, generated, binary, unsupported, or otherwise ineligible units>
Unknowns: <unresolved identity/access/provenance/compatibility>
Read-only context: <required evidence outside selected units>
Reconciliation: inventory <N> = writable <W> + read-only/protected <R> + excluded <X> + inaccessible <I> + NOT_CHECKED <U>; use literal integers
Pre-existing dirty paths: <frozen selected/unrelated paths, or none>
Formatter capability: <READY | NOT_FOUND | AMBIGUOUS; discovery evidence, or NOT_CHECKED: reason>
Baseline proof: <binding status/hashes/checks/tool availability>
Formatter check: <READY: exact scoped owned command/flags; otherwise NOT_RUN: reason>
Formatter write: <READY: exact scoped owned command/flags; otherwise NOT_RUN: reason>
```
