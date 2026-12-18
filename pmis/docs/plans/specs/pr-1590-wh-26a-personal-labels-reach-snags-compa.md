# WH-26a: personal labels reach snags, companies and warehouse items; labels column and filter in the table standard (migration 1513)

Spec note for PR #1590, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-26a: personal labels reach snags, companies and warehouse items; labels column and filter in the table standard (migration 1513)
- Base branch: `main`
- Size: 20 files changed, 390 insertions(+), 24 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1513_label_kinds_more.sql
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
- en (6): column, filter_kind, filter_all, snag_item, company_item, warehouse_item
- ar (6): column, filter_kind, filter_all, snag_item, company_item, warehouse_item

## Tests added
- WH-26 (migration 1513): snags, companies and warehouse items take labels; context stays register-only (`apps/api/test/labels.test.ts`)
- StandardTable labels (WH-26) (`apps/web/src/components/standardTableLabels.test.tsx`)
- shows the label column with a picker per row and filters rows by one of my labels (`apps/web/src/components/standardTableLabels.test.tsx`)
- a table without labelsKind has neither the column nor the filter (`apps/web/src/components/standardTableLabels.test.tsx`)
- WH-26: snags, companies and warehouse items take labels and My labels links back to them (`apps/web/src/pages/labels.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1513_label_kinds_more/migration.sql`
- `apps/api/src/labels/labels.service.ts`
- `apps/web/src/api/labels.ts`
- `apps/web/src/api/qc.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.labels.ts`
- `apps/web/src/pages/MyLabels.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `contracts/openapi.yaml`
- `db/sql/1513_label_kinds_more.sql`
Tests:
- `apps/api/test/labels.test.ts`
- `apps/web/src/components/standardTableLabels.test.tsx`
- `apps/web/src/pages/labels.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-labels-more-kinds.md`
- `docs/ops/personal-labels.md`
- `docs/reference/relations-map.md`
