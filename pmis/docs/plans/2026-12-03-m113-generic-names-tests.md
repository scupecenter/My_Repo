# Generic region names in tests, mocks and the local build seed (m113)

Status: built. Migration 4761 (mirror `db/sql/4761_region_area_aliases_generic.sql`), contract history 0.15.4761.

## The ask (master-list row m113)
Scan the seeds (0013_reference_seed and tests) for real region names and replace them with generic names per the
public-repo rule, no behaviour change.

## What was already done
Migration 0948 (RN-1, merged) renamed the seeded regions to "Region 1".."Region 7" (EN/AR) and added the plain
aliases; the codes and the old aliases are kept. The historical seed migration 0013 is immutable by the additive
rule and stays as history.

## What this adds
- **Tests and mocks**: every real place name in `apps/api/test` and `apps/web/src` (fixtures, identifiers,
  display strings, the map mock keys, the i18n city lists) now uses the generic names: seed regions by their new
  names (Tripoli -> Region 1, Zawia -> Region 4, Benghazi -> Region 5, Sebha -> Region 7, Arabic likewise) and the
  non-seed towns of the map mock as Point 2..6. `Africa/Tripoli` (the IANA timezone) and the region CODES
  (TRIPOLI, BENGHAZI, ... - import keys kept by 0948) are not touched.
- **The "Area" aliases follow the rename** (migration 4761): a file that says "Region 1 Area" resolves like
  "Tripoli Area" did; old aliases kept. Additive, idempotent.
- `pmbuild.local.mjs` seeds the generic names directly; the schema.prisma comment lists codes only.

## Deliberately left
- `staff_registry.region` CHECK and stored values, and the fleet `home_region` list: stored production values,
  not seeds or tests. Genericising them changes stored data and needs its own row.
- The logs field `at_tripoli` (a field name in the logs contract): renaming is a contract change.
- `common-passwords.ts` denylist: security behaviour, not client data.

## Tests
The 24 touched web suites pass (incl. the Arabic template-mapping render and the map tests). The API suites need
Postgres, which this box does not have; CI runs them. The one expectation that renamed a DB-resolved alias
("Region 1 Area") is backed by migration 4761.
