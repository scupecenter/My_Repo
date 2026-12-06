# LH-7: roll-up values as a list column, sort, filter, export (migration 1198)

Spec note for PR #1005, extracted from the diff against its base branch (`feat/lh7-stored-rollups`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LH-7: roll-up values as a list column, sort, filter, export (migration 1198)
- Base branch: `feat/lh7-stored-rollups`
- Size: 18 files changed, 353 insertions(+), 26 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1198_rollup_list_values.sql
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
- en (2): rollup_sort, rollup_sort_none
- ar (2): rollup_sort, rollup_sort_none

## Tests added
- roll-up list values (migration 1198) (`apps/api/test/rollups.test.ts`)
- offers the column and sorts by it, no value last (`apps/api/test/rollups.test.ts`)
- leaves a roll-up out for a person who may not read the source register (`apps/api/test/rollups.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1198_rollup_list_values/migration.sql`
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
- `db/sql/1198_rollup_list_values.sql`
Tests:
- `apps/api/test/rollups.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-rollup-list-column.md`
