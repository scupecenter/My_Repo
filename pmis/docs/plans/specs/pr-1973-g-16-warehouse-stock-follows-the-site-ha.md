# G-16: warehouse stock follows the site handover (3640)

Spec note for PR #1973, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: G-16: warehouse stock follows the site handover (3640)
- Base branch: `main`
- Size: 25 files changed, 1824 insertions(+), 184 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3640_warehouse_handover_close.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/warehouse-handover-close (`apps/api/src/warehouse/handover-close.controller.ts`)
- PUT /settings/warehouse-handover-close (`apps/api/src/warehouse/handover-close.controller.ts`)
- GET /warehouse/handover-close (`apps/api/src/warehouse/handover-close.controller.ts`)

## Contract paths added
- /settings/warehouse-handover-close
- /warehouse/handover-close

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (26): tab_handover, title, note, enabled, enabled_note, task, tolerance, readonly, confirm, site_title, net, used, variance, state_closed, state_surplus, state_shortfall, state_no_usage, off, state, col_site, col_item, col_handover_date, col_net, col_used, col_variance
- ar (26): tab_handover, title, note, enabled, enabled_note, task, tolerance, readonly, confirm, site_title, net, used, variance, state_closed, state_surplus, state_shortfall, state_no_usage, off, state, col_site, col_item, col_handover_date, col_net, col_used, col_variance

## Tests added
- stock follows handover (`apps/api/test/handover-close.test.ts`)
- is off by default with task D17 and tolerance 0 (`apps/api/test/handover-close.test.ts`)
- the writer validates the body (`apps/api/test/handover-close.test.ts`)
- derives nothing while off, and a switched-on reader returns a list (`apps/api/test/handover-close.test.ts`)
- pmis_app can run the reader and the writer (`apps/api/test/handover-close.test.ts`)
- stock follows handover (`apps/web/src/pages/settings/handoverClose.test.tsx`)
- is off by default and derives nothing (`apps/web/src/pages/settings/handoverClose.test.tsx`)
- needs a valid body, the version and a reason to save (`apps/web/src/pages/settings/handoverClose.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3640_warehouse_handover_close/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/warehouse/handover-close.controller.ts`
- `apps/api/src/warehouse/handover-close.service.ts`
- `apps/web/src/api/handoverClose.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/HandoverStockTable.tsx`
- `apps/web/src/components/SiteHandoverStock.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/settings/HandoverCloseSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/3640_warehouse_handover_close.sql`
Tests:
- `apps/api/test/handover-close.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/handoverClose.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-g16-stock-follows-handover.md`
- `docs/ops/warehouse-handover-close.md`
- `docs/specs/g16-stock-follows-handover.md`
