# LH-14: stored derive values as a list column, sort, filter, export (migration 1766)

Spec note for PR #1010, extracted from the diff against its base branch (`build/lh14-derive-store-reland`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LH-14: stored derive values as a list column, sort, filter, export (migration 1766)
- Base branch: `build/lh14-derive-store-reland`
- Size: 18 files changed, 359 insertions(+), 20 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1766_derive_list_values.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (2): derive_sort, derive_sort_none
- ar (2): derive_sort, derive_sort_none

## Tests added
- derive list column (migration 1766) (`apps/api/test/derive-store.test.ts`)
- offers a store rule as a column and sorts by it; a show rule is not a column (`apps/api/test/derive-store.test.ts`)
- derive store mode: the view right of the source register (`apps/api/test/derive-store.test.ts`)
- withholds the column from a caller without the view right of the source register and keeps it for one who has it (`apps/api/test/derive-store.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1766_derive_list_values/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/exports/master-export.service.ts`
- `apps/api/src/exports/master-layout.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/views/filter-catalog.service.ts`
- `apps/api/src/views/filter-compiler.ts`
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Register.tsx`
- `contracts/openapi.yaml`
- `db/sql/1766_derive_list_values.sql`
Tests:
- `apps/api/test/derive-store.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-derive-list-column.md`
