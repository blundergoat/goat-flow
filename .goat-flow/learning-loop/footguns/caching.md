---
category: caching
last_reviewed: 2026-12-06
---

## Footgun: TTL'd cache invalidation MUST travel with every writer, not just the writer the bug surfaced from

**Status:** active | **Created:** 2026-05-25 | **Evidence:** EXTERNAL_REFERENCE

**Prevention:**
1. Identify which writes can change a cached result while readers still hold it. Check inserts, updates, deletes, bulk imports, resets and reloads against the cache lifetime.
2. Keep invalidation with the code that owns the cached data so each writer can use the same rule.
3. Check the reader too. A reader that revalidates the backing file on every access can detect a write without a separate invalidation call.
4. A test for a new mutator against a cached resource asserts the cache returns the post-mutation value.

**Symptoms:** A read-side cache returns stale data after a write completes, then self-heals at TTL expiry, so the bug looks transient and timing-dependent. Count-style caches are worst: callers see plausible wrong totals with no way to tell fresh from stale.

**Why it happens:** The developer who adds a cache adds invalidation to the path they observe. Other mutators in other files never import the invalidation primitive because the cache is not visible from there.

**Evidence:** External, promptfoo PRs #9421 and #9431 (May 2026): `getCachedResultsCount()` was cached with a 5-minute TTL, the insert paths never invalidated it, and after that two-line fix the delete path `deleteErrorResults()` shipped the same bug because it lived in a different file. Local caches, re-read 2026-08-01: `src/cli/facts/fs.ts` (search: `contentCache`, `existsCache`, `directoryReadCache`, `globCache`) are four `Map`s closure-scoped inside their factories, so one facts pass cannot serve another stale data, and the exposure returns the moment an adapter outlives a pass, for example a file-watcher refresh. `src/cli/manifest/manifest.ts` (search: `resetManifestCache`) exposes a reset for tests that reload the manifest in one process. `src/cli/server/dashboard-assets.ts` (search: `loadDashboardAssetCached`) checks the resolved path, modification time and size on each read before reusing the bytes.
