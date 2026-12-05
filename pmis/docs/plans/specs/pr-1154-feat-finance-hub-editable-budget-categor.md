# feat(finance-hub): editable budget categories

Spec note for PR #1154, extracted from the diff against its base branch (`feat/equipment-cost`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(finance-hub): editable budget categories
- Base branch: `feat/equipment-cost`
- Size: 69 files changed, 2895 insertions(+), 330 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1051_dash_index_texts.sql, 1052_dash_ops_cpi.sql, 1053_contract_value.sql, 1054_po_value.sql, 1055_equipment_cost.sql, 1056_budget_category.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /dashboard/index-texts (`apps/api/src/dashboard/dashboard-settings.controller.ts`)
- PUT /dashboard/index-texts (`apps/api/src/dashboard/dashboard-settings.controller.ts`)

## Contract paths added
- /settings/dashboard/index-texts

## Schema models added
- none

## Settings keys referenced
- spi.ahead
- spi.on
- spi.behind
- spi.explain
- cpi.ahead
- cpi.on
- cpi.behind
- cpi.explain
- admin.settings
- fbudget.category
- fbudget.category_hint
- fbudget.no_category
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (359): zoom_in, zoom_out, show_outline, show_tiles, missing, cluster_tip, legend, title, note, enabled, tile_url, tile_url_note, tile_url_bad, min_zoom, max_zoom, default_zoom, zoom_bad, center_lat, center_lon, attribution, attribution_note, coords_title, coords_note, coords_ok, coords_ok_hint
- ar (367): zoom_in, zoom_out, show_outline, show_tiles, missing, cluster_tip, legend, title, note, enabled, tile_url, tile_url_note, tile_url_bad, min_zoom, max_zoom, default_zoom, zoom_bad, center_lat, center_lon, attribution, attribution_note, coords_title, coords_note, coords_ok, coords_ok_hint

## Tests added
- budget category (1056) (`apps/api/test/budget-category.test.ts`)
- has the list with four starting values (`apps/api/test/budget-category.test.ts`)
- patched admin_set_finance_budgets once (`apps/api/test/budget-category.test.ts`)
- contract value (1053) (`apps/api/test/contract-value.test.ts`)
- has the Currency list with LYD, USD and EUR (`apps/api/test/contract-value.test.ts`)
- has the two register fields and the two columns (`apps/api/test/contract-value.test.ts`)
- patched the validation and the approval trigger once (`apps/api/test/contract-value.test.ts`)
- dashboard catalogue: CPI card (1052) (`apps/api/test/dashboard-cpi-card.test.ts`)
- lists the card once, before regions, and keeps the older cards (`apps/api/test/dashboard-cpi-card.test.ts`)
- equipment cost (1055) (`apps/api/test/equipment-cost.test.ts`)
- has the purchase fields and the invoice field (`apps/api/test/equipment-cost.test.ts`)
- declares the link once, not enforced (`apps/api/test/equipment-cost.test.ts`)
- SPI and CPI wording (contract 0.15.1054): default edges, admin-only write, order and key rules, version, audit, empty text drops back to built-in (`apps/api/test/f20-dashboard-settings.test.ts`)
- finance budget report: actual = invoices + net advances (`apps/api/test/finance-budget-advances.test.ts`)
- adds the net approved advances to the site line, only for a caller who reads the Advances register (`apps/api/test/finance-budget-advances.test.ts`)
- finance budget report: earned value follows the weight tree, not the task share (`apps/api/test/finance-budget-ev-weight-tree.test.ts`)
- a site with approved milestone tasks but no measured weight-tree items has no progress (`apps/api/test/finance-budget-ev-weight-tree.test.ts`)
- order value (1054) (`apps/api/test/po-value.test.ts`)
- has po_value and po_currency on the Procurement register (`apps/api/test/po-value.test.ts`)
- index reading (`apps/web/src/lib/indexReading.test.ts`)
- bands the value (`apps/web/src/lib/indexReading.test.ts`)
- uses the typed wording first, then the translation (`apps/web/src/lib/indexReading.test.ts`)
- CPI dashboard card (`apps/web/src/pages/dashboardCpi.test.tsx`)
- shows the portfolio CPI with its label and explanation and the lowest lines (`apps/web/src/pages/dashboardCpi.test.tsx`)
- renders nothing when the report is not available to the caller (`apps/web/src/pages/dashboardCpi.test.tsx`)
- SPI and CPI wording (`apps/web/src/pages/settings/indexTexts.test.tsx`)
- the rule: both edges above 0 up to 10, lower below upper (`apps/web/src/pages/settings/indexTexts.test.tsx`)
- shows the stored edges, saves a typed wording with a reason and moves the version (`apps/web/src/pages/settings/indexTexts.test.tsx`)
- the server refuses a bad order, a missing reason and a stale version (`apps/web/src/pages/settings/indexTexts.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1051_dash_index_texts/migration.sql`
- `apps/api/prisma/migrations/1052_dash_ops_cpi/migration.sql`
- `apps/api/prisma/migrations/1053_contract_value/migration.sql`
- `apps/api/prisma/migrations/1054_po_value/migration.sql`
- `apps/api/prisma/migrations/1055_equipment_cost/migration.sql`
- `apps/api/prisma/migrations/1056_budget_category/migration.sql`
- `apps/api/src/dashboard/dashboard-settings.controller.ts`
- `apps/api/src/dashboard/dashboard-settings.schema.ts`
- `apps/api/src/dashboard/dashboard-settings.service.ts`
- `apps/api/src/finance-hub/finance-budget.service.ts`
- `apps/web/src/api/dashboardSettings.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/indexReading.ts`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/dashboardCpi.tsx`
- `apps/web/src/pages/dashboardIndexReading.tsx`
- `apps/web/src/pages/dashboardScurve.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/FinanceBudgets.tsx`
- `apps/web/src/pages/settings/IndexTexts.tsx`
- `contracts/openapi.yaml`
- `db/sql/1051_dash_index_texts.sql`
- `db/sql/1052_dash_ops_cpi.sql`
- `db/sql/1053_contract_value.sql`
- `db/sql/1054_po_value.sql`
- `db/sql/1055_equipment_cost.sql`
- `db/sql/1056_budget_category.sql`
Tests:
- `apps/api/test/budget-category.test.ts`
- `apps/api/test/contract-value.test.ts`
- `apps/api/test/dashboard-cpi-card.test.ts`
- `apps/api/test/equipment-cost.test.ts`
- `apps/api/test/f20-dashboard-settings.test.ts`
- `apps/api/test/finance-budget-advances.test.ts`
- `apps/api/test/finance-budget-ev-weight-tree.test.ts`
- `apps/api/test/po-value.test.ts`
- `apps/web/src/lib/indexReading.test.ts`
- `apps/web/src/pages/dashboardCpi.test.tsx`
- `apps/web/src/pages/financeHub.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/indexTexts.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-budget-actual-advances.md`
- `docs/changelog-fragments/2026-11-29-budget-category.md`
- `docs/changelog-fragments/2026-11-29-budget-ev-weight-tree.md`
- `docs/changelog-fragments/2026-11-29-contract-value.md`
- `docs/changelog-fragments/2026-11-29-dashboard-cpi-card.md`
- `docs/changelog-fragments/2026-11-29-dashboard-index-reading.md`
- `docs/changelog-fragments/2026-11-29-dashboard-index-texts.md`
- `docs/changelog-fragments/2026-11-29-equipment-cost.md`
- `docs/changelog-fragments/2026-11-29-finance-hub-cpi-reading.md`
- `docs/changelog-fragments/2026-11-29-po-committed.md`
- `docs/customer/finance-hub.md`
- `docs/reference/relations-map.md`
- `docs/spec/budget-actual-cost-advances.md`
- `docs/spec/budget-category.md`
- `docs/spec/budget-ev-weight-tree.md`
- `docs/spec/contract-value.md`
- `docs/spec/dashboard-cpi-card.md`
- `docs/spec/dashboard-index-reading.md`
- `docs/spec/dashboard-index-texts.md`
- `docs/spec/equipment-cost.md`
- `docs/spec/finance-hub-cpi-reading.md`
- `docs/spec/po-committed.md`
