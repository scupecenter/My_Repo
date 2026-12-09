# Staff check generic regions (split from m113, PR 2365)

Date: 2026-12-03. Migration 2805 (`db/sql/2805_staff_check_generic_regions.sql` and `apps/api/prisma/migrations/2805_staff_check_generic_regions`, byte-identical).

## Why
PR 2365 (m113) made the region names in tests, mocks and seeds generic (migration 0948 names: Region 1 to Region 7). It left out the stored data that still carries the old names: the staff registry home region (a hard-coded CHECK and the same list in the writer) and the fleet home-region list. This is that part.

## Decisions
1. Staff registry stores `Region N` (N is the region id) or `All`. Region ids and codes are keys and do not change.
2. The hard-coded CHECK becomes a pattern CHECK (`region = 'All' OR region ~ '^Region [0-9]{1,2}$'`). Which ids exist is checked by the writer through `staff_region_normalise(text)`, which reads the `regions` table.
3. Input stays backward compatible: an old name (Tripoli, Middle, WM, Zawia, Benghazi, GM, Sebha) or a region code, in any case, is turned into `Region N`. An unknown value is refused (422 on `/region`).
4. Fleet: the HomeRegion list keeps its codes, because they are the stored vehicle `home_region` keys that `fleet_availability` and the out-of-region rule compare. Only the labels become `Region N` / `منطقة N`, and only while the label is still the seeded one (a label an administrator changed is kept), as 0948 did. Nothing in `vehicles.data` is rewritten.
5. Contract: `StaffRegion` is a string pattern, not the old enum.

## Data migration (safe, idempotent)
- Adds `staff_registry.region_legacy` (nullable text), drops the old CHECK, copies each row's old value to `region_legacy`, sets `region` to the generic name, adds the new CHECK. Only rows that still hold an old name are touched, so a second run changes nothing.
- The writer `people_save_staff` is patched in place from its stored text (the pattern of 0371); it fails loudly if the lines it expects are not found.
- The fleet labels are updated only while equal to the seeded value.

## Rollback
```
ALTER TABLE staff_registry DROP CONSTRAINT staff_registry_region_check;
UPDATE staff_registry SET region = region_legacy WHERE region_legacy IS NOT NULL;
ALTER TABLE staff_registry ADD CONSTRAINT staff_registry_region_check
  CHECK (region IN ('Tripoli','Middle','WM','Zawia','Benghazi','GM','Sebha','All'));
UPDATE list_values SET label_en = code WHERE catalogue_code = 'HomeRegion' AND label_en ~ '^Region [0-9]$';
```
Then restore the `people_save_staff` region lines from migration 0142 and the Arabic fleet labels from 0076. No data is lost: `region_legacy` keeps every earlier value.

## New objects and security
Column `staff_registry.region_legacy`; function `staff_region_normalise(text)` (STABLE, REVOKE ALL FROM PUBLIC, EXECUTE to pmis_definer and pmis_app). No new table, no RLS or permission change.

## Tests
- API `staff-registry.test.ts`: generic expectations, old name accepted and stored generic, `Region 99` and `Misrata` refused, normaliser cases, old name refused by the table; the draft CSV loads through the normaliser.
- db-security `E8` case SR-15: normaliser results, no old name stored, helper closed to PUBLIC, CHECK shape.
- Needs Postgres, so CI runs them.

## Not changed
The draft CSV (`db/seed/staff-registry.draft.csv`) keeps the old names; `tools/staff-registry/check_registry.py` accepts both forms.
