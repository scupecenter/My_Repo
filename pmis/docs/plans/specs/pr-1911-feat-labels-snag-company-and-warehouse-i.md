# feat(labels): snag, company and warehouse item labels (item 26, 2041)

Spec note for PR #1911, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(labels): snag, company and warehouse item labels (item 26, 2041)
- Base branch: `main`
- Size: 19 files changed, 214 insertions(+), 25 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2041_label_kinds_more.sql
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
- en (6): column, filter_mine, filter_mine_hint, snag_item, company_item, warehouse_item_item
- ar (6): column, filter_mine, filter_mine_hint, snag_item, company_item, warehouse_item_item

## Tests added
- item 26: a personal label shows as a column on the item table and filters it (`apps/web/src/pages/warehouse.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2041_label_kinds_more/migration.sql`
- `apps/api/src/labels/labels.service.ts`
- `apps/web/src/api/labels.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.labels.ts`
- `apps/web/src/pages/MyLabels.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `contracts/openapi.yaml`
- `db/sql/2041_label_kinds_more.sql`
Tests:
- `apps/api/test/labels.test.ts`
- `apps/web/src/pages/warehouse.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-label-kinds-more.md`
