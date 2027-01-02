# ADR-064: Give each managed path one install baseline

**Status:** Accepted
**Date:** 2026-08-27
**Updated:** 2027-01-02 - dated the Bash admission value and cited the current claim-based admission. 2026-10-11 - the schema, canonical-byte, and lifecycle detail is replaced by pointers to the code that owns it; hook-only baseline publication was accepted on 2026-09-06. 2026-11-25 - install deletes proven retired files and forgets their rows (Consequences, Retired-path cleanup).

## Context

The predecessor design created disagreement by construction. `src/cli/managed-setup-state.ts` (search: `goat-flow.install-state.v1`) stored every selected preview path in `.goat-flow/state/install/<agent>.json`, and preview read only the selected agent's file although the manifest contributes project-wide paths and Codex and Antigravity share `.agents/skills/`. The RED fixture in `test/integration/setup-install-shared-state.test.ts` (search: `one baseline per managed path`) preserves the reported 1.15.1-to-1.16.0 shared-file cases: a local patch was `local-preserved` under the current Codex baseline and `both-changed` under stale Antigravity state, equal-version and unrankable disagreements stayed hidden when another agent was selected, an unselected malformed state remained `loaded`, and two synchronized public installs both exited zero. The fixture now keeps the equal-version case; `test/unit/managed-setup-preview.test.ts` (search: `unrankable versions disagree`) proves the unrankable one.

ADR-048 (search: `path-keyed exclusive claim plus expected content identity`) defines the cooperative writer primitive; this decision applies it to the complete install lifecycle rather than creating a second locking convention. Preview now reads the selection-independent v2 boundary (`src/cli/managed-setup-preview.ts`, search: `const baseline = readManagedSetupV2Baseline`).

## Decision

`.goat-flow/state/install/managed.json` is the only authoritative managed-path hash store: one row per safe project-relative path, with hashless agent receipts embedded in the same atomic file.

Agent selection chooses which current skill mirror and receipt an install handles. It never chooses a baseline for a path, and current target bytes, incoming template bytes, directory presence, filename, modification time, and selected-agent order never resolve conflicting history. The ADR-048 helper stays under `src/cli/` for reuse by other writers; no managed-install-only lock is permitted.

### Schema and canonical bytes

The v2 file (`goat-flow.install-state.v2`) holds sorted `files` rows of path, expected package hash, generation, and provenance (`verified-install` with the package version, or `legacy-v1-bootstrap` with its per-agent observations), plus hashless per-agent `receipts` that reference rows by path and generation. `src/cli/managed-setup-state.ts` (search: `ManagedInstallStateV2`) owns the shape and its validation: unknown keys, duplicate paths or agents, unsafe paths, unknown agents, empty versions, invalid hashes, unsorted arrays, and non-canonical bytes are malformed-blocking. A receipt that references a missing row or a different generation is valid stale evidence, not a parse error, so normal row replacement can stale another agent's receipt without corrupting the file. `expectedSha256` is the package hash from the last verified public install, guarded hook operation, or clean legacy bootstrap, never computed from current target bytes; receipts carry no content hash.

A row generation is a SHA-256 over the path, expected hash, and canonical provenance (`src/cli/managed-setup-state.ts`, search: `row-generation.v1`), so equivalent final state does not depend on install order; re-verifying the same triple preserves it, and a monotonic counter was rejected because installing Antigravity then Claude would assign different generations than the reverse order. The file has one canonical byte form (fixed key order; rows, receipts, and observations sorted; two-space indentation; one trailing newline), and a reader parses, validates, reserializes, and requires exact byte equality before the state can authorize a replacement.

### Row and receipt transitions

A verified public install writes, for every current system-owned exact-copy path in the selected agent's complete preview, the incoming package hash with `verified-install` provenance for the executing version, recomputes generations (identical rows keep theirs), and leaves rows outside its path set byte-identical, including other agents' unique rows and orphans, except as Retired-path cleanup below allows. After all selected paths pass post-write verification, it replaces the selected agent's receipt with the exact sorted path/generation set just verified, then canonicalizes and atomically replaces `managed.json` once. Repeating a confirmed install produces identical bytes and no replacement.

A stored receipt is `confirmed` only when its package version equals the executing version, its path set equals the current system-owned exact-copy set for that agent, every referenced row exists at the referenced generation, every target is a safe regular file whose hash equals the row's expected hash, and that agent's legacy cutover marker is exact. Any of those failing makes it `stale`, which removes installation-selection authority but keeps the canonical row, because a legitimate local edit still needs the old expected hash to classify as `local-preserved` or `both-changed`. An agent imported from valid v1 state but not yet verified under v2 is `legacy-unconfirmed`. No directory or shared path is evidence that an agent is installed.

### Guarded hook-only row publication

A guarded hook sync or toggle may publish canonical rows for the exact bundled hook dependencies it has just verified. It records the incoming package hash with existing `verified-install` provenance for the executing version and derives generations through the existing row constructor. It preserves unrelated rows and every existing agent receipt, except for Retired-path cleanup below, and it neither creates nor refreshes a full-install receipt. A receipt that references a changed generation becomes stale under the existing receipt rules.

Hook operations admit only clean missing or valid legacy evidence; malformed, conflicting, or cutover-incompatible state blocks before target mutation, and public install remains the cutover-recovery owner. Claims cover the complete operation, including state and marker destinations, until target verification and canonical publication finish. Missing history never authorizes replacing differing local files: differing unclassified files and proven divergence require explicit replacement intent bound to the selected project, action, destination identities, persisted choices, baseline and markers, and incoming bundle, and a changed review requires a fresh decision. Unsafe paths, newer scripts, and invalid history cannot be overridden. The writer is `src/cli/server/hook-operation.ts` (search: `executeHookChange`) with `src/cli/managed-setup-preview.ts` (search: `recordManagedHookAfterVerification`); `test/integration/managed-divergence-messaging.test.ts` (search: `before changing any hook destination`) reproduces the former registrar path mutating config before a malformed-provider refusal, replacing unclassified files without confirmation, and ignoring unsafe install-state evidence.

### Public status vocabulary

Preview's `baselineStatus` is exactly one of `missing`, `loaded`, `malformed-blocking`, `conflicting`, or `cutover-incompatible`; `invalid` is retired because it blurred repairable shape failures and contradictory valid evidence. `malformed-blocking` and `conflicting` block every selected agent. `cutover-incompatible` names valid v2 state whose legacy marker set is incomplete or was replaced by a v1 writer; its rows remain the baseline, but a public apply repairs all markers under claims before target mutation. Per-agent evidence is `confirmed`, `stale`, `legacy-unconfirmed`, or absent; per-row non-authoritative evidence is `orphan`. Text and JSON output use these tokens with the affected agent or path, the reason, and a non-force recovery. A force flag never changes baseline, bootstrap, receipt, cutover, or orphan evidence.

### Selection-independent v1 bootstrap

When `managed.json` is absent, every known `.goat-flow/state/install/<agent>.json` is inventoried before any selected-agent preview can authorize a write. Each must be a safe regular file passing the complete v1 schema, agent, path, uniqueness, hash, and version checks, and one malformed file, selected or not, makes the global result `malformed-blocking` with nothing written. For each path in a clean inventory: identical hashes are accepted with every agreeing observation recorded; differing hashes require every version to pass the plain `X.Y.Z` comparator in `src/cli/version-compare.ts` (search: `isReleaseVersion`), keep only the highest-precedence observations, and accept them when they agree; an unrankable disagreeing observation or an equal-precedence disagreement returns `conflicting` and blocks the whole bootstrap. Current bytes and templates never invent history, so both selection orders produce identical virtual v2 bytes or the same refusal.

A dry run reports without writing. An applying install acquires the complete ADR-048 claim batch, repeats inventory and resolution, publishes a receipt-free canonical `managed.json`, then replaces or creates every known agent file in place as a hashless cutover marker (`src/cli/managed-setup-preview.ts`, search: `v1-cutover`) that names `managed.json` and whether legacy evidence was migrated or absent. Imported hashes exist only in `managed.json`. If marker publication fails, no target mutation or confirmed receipt occurs and a later install retries the markers. Once `managed.json` exists, v1 hashes are never read as authority; a newly appearing v1 file is `cutover-incompatible`, stales receipts, and is converted only by a claimed public install.

### Old-reader and direct-installer cutover

The markers deliberately make a v1-only CLI reject every agent's state as an unknown schema. Silent fallback to v1 is forbidden.

The public CLI admits an install by acquiring the complete claim batch (`src/cli/install-command.ts`, search: `function acquireManagedInstallClaims`) before it calls the native installer. A direct call to that installer refuses before mutation when managed or legacy state exists (`src/cli/installer/apply.ts`, search: `managed install state requires the public CLI`). The refusal names the public `goat-flow install` command and never recommends force.

Before 1.19.0, the Bash installer made the same refusal unless the v2-aware CLI supplied `GOAT_FLOW_INSTALL_ADMISSION=v2` after claim acquisition and revalidation. That value was a cooperative compatibility guard, not a security credential. It went away with the Bash installer at commit `2cc5b6d2`.

### Claimed install lifecycle

An applying install captures expected identities for every target it may write, `managed.json`, and every legacy marker path; acquires the complete sorted ADR-048 claim batch, where contention exits non-zero before any mutation (`src/cli/install-command.ts`, search: `Managed install is busy`); re-reads every identity and rebuilds the preview under the claims, aborting on any change; completes the receipt-free bootstrap and cutover markers when required; applies the targets through the admitted installer and verifies every expected system-owned byte; atomically replaces the one canonical state candidate containing the selected confirmed receipt; and releases only claims whose owner identity still matches.

The claim protects the whole read, admission, mutation, verification, and publication interval; it does not turn several renames into a filesystem transaction or cover non-cooperating manual edits. If the state candidate cannot be staged, flushed, or replaced after targets verified, the previous `managed.json` stays byte-identical, no receipt appears, and the command exits non-zero saying that managed files were verified but install state was not recorded, with the rerun command as the recovery; rerunning after repairing write access needs no force.

### Orphans

An orphan is a stored row absent from the manifest-derived managed path union and every stored receipt. It stays visible as `orphan` with no preview, overwrite, installed-agent, audit, or hook authority. Stale receipt references prevent orphan classification until the receipt is replaced. Bootstrap never deletes rows. Ordinary install deletes only the rows Retired-path cleanup below names.

### Deterministic decision table

| Case | Outcome |
| --- | --- |
| Pristine shared hook under stale 1.15.1 and current 1.16.0 agent state | Bootstrap chooses the one highest-precedence agreed row; selection cannot make it `both-changed` |
| Locally patched shared hook | The canonical row keeps the old package hash; an unchanged incoming hash reports `local-preserved` for every agent, and the changed bytes stale receipts without authorizing replacement |
| Shared `.agents/skills/` path | One row; Codex and Antigravity receipts may reference the same generation |
| Unique `.claude/skills/` path | One row that survives other-agent installs; only a Claude receipt references it |
| Antigravity then Claude versus Claude then Antigravity | Byte-identical final `managed.json` |
| Equal-precedence v1 hashes disagree, or unrankable versions disagree | Global `conflicting`; every selection blocks without writes |
| Any v1 file malformed, selected or not | Global `malformed-blocking`; no bootstrap or target write |
| Receipt package, path set, row, generation, target safety, or target bytes change | Receipt `stale`; it cannot select a confirmed installed agent |
| Two public installs overlap | One holds the claim batch; the contender exits non-zero before its first mutation |
| Post-verification state commit fails | Previous state byte-identical, no receipt, exact non-force recovery printed |
| Valid v1 cutover | Receipt-free v2 published, all known v1 paths become markers, then targets may mutate |
| v1-only CLI or direct installer call after cutover | Old preview rejects the marker; the direct call refuses before mutation |
| Row absent from manifest and every receipt | Visible `orphan`, no authority, retained |

## Failure Mode Comparison

| Option | What fails | Verdict |
| --- | --- | --- |
| Complete per-agent baselines | Shared hooks and `.agents/skills/` regain several expected hashes and selection-dependent overwrite decisions | Rejected |
| A `shared.json` split by folder | `.agents/skills/` is shared by two agents while other mirrors are unique; folder ownership does not model path identity | Rejected |
| Rewrite every agent baseline after each install | A crash or non-cooperating writer leaves duplicates disagreeing; several files cannot commit one receipt atomically | Rejected |
| Receipts in separate files | Row changes and confirmation cannot publish in one atomic replacement | Rejected |
| Monotonic numeric generations | Equivalent install orders assign different generations | Rejected |
| Resolve migration with current bytes, templates, filenames, mtimes, or selected agent | Ambiguous history becomes false overwrite authority | Rejected |
| Claim only the final state write | Two installers interleave target mutation before either state commit | Rejected |
| Path-keyed state, embedded receipts, full-lifecycle ADR-048 claims | A crashed cooperative writer blocks availability, and manual edits stay outside enforcement | Accepted |

## Consequences

### Storage relocation — 2026-09-13

Installation evidence now lives in `.goat-flow/state/install/`; the former `.goat-flow/install-state/` directory is an upgrade input only. Public install validates its preview, then relocates the complete directory without rewriting records, rebuilds the preview and acquires its usual complete write-claim batch. Dry-run reads the sole existing location; two installation directories are ambiguous and block instead of selecting or merging their baselines. All writers must be stopped and upgraded before relocation; the user selected removal of old paths, so running an older CLI afterward is unsupported. Schemas, row generations, embedded receipt placement and per-agent cutover semantics remain unchanged. This is separate from the v1-to-v2 evidence migration. Evidence: `src/cli/local-state-migration.ts` (search: `installStateRelativeDirectory`), `test/integration/setup-install-shared-state.test.ts` (search: `previews legacy evidence without writes`).

### Retired-path cleanup — 2026-11-25

One table (`src/cli/retired-paths.ts`, search: `RETIRED_PATHS`) names the files earlier releases installed and this one dropped: the 10 retired Bash hook files and the 2 renamed writing playbooks, measured from real projects' install records. For each path, install:

- deletes the file when its bytes equal the agreed record hash, including hashes in v1 per-agent records that convert unchanged. Retired runtime files also require every provider to stop referencing the retired runtime.
- keeps an edited, unrecorded, linked or user-owned-marked file and names it, with how to finish;
- deletes an edited regular file only when `--force-path` names that exact path and the bytes still match the preview. The same provider check applies to retired runtime files. `--force-managed` preserves edited bytes.
- once the file is absent, drops its row and every stale-receipt reference to it; a guarded hook sync applies this step too.

No other row is deleted; an orphan outside the table follows Orphans above. Evidence: `src/cli/installer/retired-runtime.ts` (search: `forgetAbsentRetiredRows`), `test/integration/setup-install-retired-runtime-cleanup.test.ts` (search: `retired files recorded by an older release`).

- Preview, post-verification, audit, and hook status consume one strict state facade; the hook-specific `expectedHashSets` reconciliation is obsolete.
- The v2 file and cutover markers are gitignored local evidence and must not contain target bytes, absolute paths, timestamps, process IDs, or secrets.
- A malformed unselected v1 file blocks first bootstrap, trading availability for history that agent choice cannot rewrite; old direct installer use is an explicit refusal after cutover.

## Reversibility

v2 state has shipped in 1.17.0 and consumer projects write it. Changing row-generation inputs, bootstrap precedence, receipt location, or cutover-marker semantics now requires a new schema and migration decision. Returning to per-agent hash ownership is not a safe rollback: any rollback must preserve `managed.json`, keep old and direct writers blocked, and provide an explicit reader or export path for its evidence. Revisit if Linux and Windows cannot pass the identical ADR-048 helper contract, if row generation is not byte-stable across platforms, or if the state-only cutover cannot make every old writer fail before mutation; do not weaken those failures into advisory warnings.
