---
category: config
last_reviewed: 2026-12-12
---

## Footgun: Ordinary hook persistence can inherit an off choice from a different policy

**Status:** active | **Created:** 2026-09-18 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Ordinary hook writes preserve a missing policy's default; only explicit upgrade migration records inherited choices.
**Trigger phase:** ACT
**hallucination-risk:** high

**Prevention:** Keep inheritance in explicit migration and installer upgrade preparation. Generic `setHookEnabled` and `prepareHookConfig` must preserve missing/default-on and explicit Git choices, even when another policy is off. Verify current-installed Sync and an unrelated toggle with the Git key absent; an ownership-byte review is not a substitute for this persistence check.

**What happened:** With current trusted policy files, `deny-dangerous: {enabled: false}` and no Git choice, reads reported Git protection on. An unrelated toggle and Sync saved `deny-git-mutations: {enabled: false}` and disabled protection without a policy review. The preparation code inherited the sibling's off choice; unchanged ownership bytes bypassed upgrade review.

**Evidence:** `src/cli/config/writer.ts` (search: `setHookEnabled`, `prepareHookConfig`, `migrateGitHookChoice`), `src/cli/installer/config.ts` (search: `insertHookEntry`) and `test/integration/hook-effective-state.test.ts` (search: `preserves a missing Git choice during current-installed`). The five fresh persistence regressions failed before inheritance was removed from generic actions and passed afterward; explicit migration and later independent toggles remain covered in `test/unit/config-writer.test.ts` (search: `inherits the Git choice once`).

**Upgrade check (2026-12-12):** Compare the running guards with the switches the installer will save, even when all policy files match. In the 1.16.0 regression project, the combined Bash guard still blocked Git writes. The preview read the missing Git choice as On. Migration inherited Off from `deny-dangerous`, and the upgrade restored only the general guard.

`src/cli/upgrade-preview.ts` (`prepareUpgradeHooks`) now reads the migrated choices from `src/cli/installer/config.ts` (`reviewedHookConfig`) before deciding which guards to keep. `test/integration/setup-install-upgrade.test.ts` (search: `keeps both protections from the combined guard`) applies that upgrade with matching policy files and checks both saved switches for every enrolled agent.

## Resolved Entries

> Historical record. These entries are no longer active traps.
