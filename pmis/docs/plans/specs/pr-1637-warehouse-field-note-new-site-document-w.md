# Warehouse field note: new site document with task/snag links, RMA order/region prefill (WH-10, migration 1592)

Spec note for PR #1637, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Warehouse field note: new site document with task/snag links, RMA order/region prefill (WH-10, migration 1592)
- Base branch: `main`
- Size: 26 files changed, 777 insertions(+), 20 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021339_wh_field_note_links.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /movements/last-line (`apps/api/src/warehouse/warehouse.controller.ts`)

## Contract paths added
- /warehouse/movements/last-line

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (26): mv_reverse_done, new_doc, doc_type, rt_te_dn, rt_cw_dn, rt_te_rn, rt_cw_rn, nd_order, nd_task, nd_snag, nd_reason, rn_reason_Faulty_or_Damaged, rn_reason_Relocation, rn_reason_Cancellation, rn_reason_Other, rn_reason_Dismantle, nd_lines, nd_add, nd_add_hint, nd_del, nd_del_hint, nd_nearest, nd_nearest_hint, nd_nearest_denied, nd_nearest_none
- ar (26): mv_reverse_done, new_doc, doc_type, rt_te_dn, rt_cw_dn, rt_te_rn, rt_cw_rn, nd_order, nd_task, nd_snag, nd_reason, rn_reason_Faulty_or_Damaged, rn_reason_Relocation, rn_reason_Cancellation, rn_reason_Other, rn_reason_Dismantle, nd_lines, nd_add, nd_add_hint, nd_del, nd_del_hint, nd_nearest, nd_nearest_hint, nd_nearest_denied, nd_nearest_none

## Tests added
- WH-10 field note links, last line and RMA order/region prefill (migration 1592, contract 0.15.1592) (`apps/api/test/warehouse-logistics.test.ts`)
- returns the unit and the last quantity of an item, filtered by type and site; 404 on an unknown item, 422 on a bad type (`apps/api/test/warehouse-logistics.test.ts`)
- prefill adds the supplier of the order on the item's latest document and the region vendor of its latest site movement (`apps/api/test/warehouse-logistics.test.ts`)
- refuses an unknown or other-site task or snag on a new document (unknown_task, task_other_site, unknown_snag, snag_other_site) (`apps/api/test/warehouse-logistics.test.ts`)
- New site document (field note) (`apps/web/src/pages/warehouseFieldNote.test.tsx`)
- suggests the type from the task, fills the last quantity of the item and posts the document with its links (`apps/web/src/pages/warehouseFieldNote.test.tsx`)
- keeps the chosen document type when a task is linked afterwards (`apps/web/src/pages/warehouseFieldNote.test.tsx`)
- fills the supplier from the order before the region vendor (`apps/web/src/pages/warehouseRmaParty.test.tsx`)
- falls back to the region vendor when no order named a supplier (`apps/web/src/pages/warehouseRmaParty.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/202701021339_wh_field_note_links/migration.sql`
- `apps/api/src/relations/entity-related.service.ts`
- `apps/api/src/warehouse/warehouse-config.service.ts`
- `apps/api/src/warehouse/warehouse.controller.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/warehouse.ts`
- `apps/web/src/api/warehouseLogistics.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `contracts/openapi.yaml`
- `db/sql/202701021339_wh_field_note_links.sql`
Tests:
- `apps/api/test/warehouse-logistics.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/warehouseFieldNote.test.tsx`
- `apps/web/src/pages/warehouseRmaParty.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-warehouse-field-note.md`
- `docs/ops/warehouse-field-note.md`
- `docs/reference/relations-map.md`
