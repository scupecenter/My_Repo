# RLS coverage: runtime inventory (S-13c)

## Problem
`tools/check-rls.mjs` (S-13) reads migration text. A table created by a path its parser cannot follow (new dynamic SQL, a function that creates tables) would pass the static check while having no row-level security.

## Change
`apps/api/test/rls-runtime-guard.test.ts` reads the migrated test database (`pg_class`, schema `public`, ordinary and partitioned tables, partitions skipped) and asserts:
1. Every table has row-level security enabled, or is listed with a reason in `tools/rls-allowlist.txt` (the same list the static check uses; `_prisma_migrations` is tooling and ignored).
2. Every allow-list entry names an existing table that still has no row-level security (a stale or redundant entry fails, so the list cannot rot).

## Not changed
No migration, table, policy, grant or role. The allow-list file is read, not edited. The static check stays; this is its twin, not a replacement.

## Checks
Runs in the API suite on CI (needs PostgreSQL 16, same as the other DB tests). Not run locally: no PostgreSQL in the build sandbox. If the first CI run lists tables, the fix is an allow-list line with a reason or enabling row-level security in a new migration, decided by the security owner.
