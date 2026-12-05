# feat(dashboard): hub tile for orders to check (FINAL-D1, stacked on #1229 #1258)

Spec note for PR #1261, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(dashboard): hub tile for orders to check (FINAL-D1, stacked on #1229 #1258)
- Base branch: `main`
- Size: 127 files changed, 5452 insertions(+), 256 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1051_dash_index_texts.sql, 1052_dash_ops_cpi.sql, 1053_contract_value.sql, 1054_po_value.sql, 1055_equipment_cost.sql, 1056_budget_category.sql, 1062_finance_cost_view.sql, 1235_dash_hub_cards.sql, 1452_time_tracking.sql, 1840_time_cost_rates.sql, 673_budget_cost.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /dashboard/index-texts (`apps/api/src/dashboard/dashboard-settings.controller.ts`)
- PUT /dashboard/index-texts (`apps/api/src/dashboard/dashboard-settings.controller.ts`)
- GET /settings/finance-rates (`apps/api/src/finance-hub/finance-budget.controller.ts`)
- PUT /settings/finance-rates (`apps/api/src/finance-hub/finance-budget.controller.ts`)
- GET /orders (`apps/api/src/finance-hub/finance-hub.controller.ts`)
- GET /week (`apps/api/src/time/time.controller.ts`)
- PUT /entries (`apps/api/src/time/time.controller.ts`)
- POST /week/submit (`apps/api/src/time/time.controller.ts`)
- POST /week/decide (`apps/api/src/time/time.controller.ts`)
- GET /team (`apps/api/src/time/time.controller.ts`)

## Contract paths added
- /finance-hub/orders
- /settings/finance-budgets
- /settings/finance-rates
- /settings/dashboard/index-texts
- /time/week
- /time/entries
- /time/week/submit
- /time/week/decide
- /time/team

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
- fhs.cost_budget_title
- fhs.cost_budget_note
- frate.hint
- frate.title
- frate.note
- frate.empty
- frate.hourly
- frate.active
- frate.add
- registers.choose
- common.save
- settings.audited
- ui.guard_settings
- common.loading
- rules.range
- tts.title
- tts.note
- tts.enabled
- and 3 more

## Strings added (key names)
- en (128): widget_cost, cost_budget_title, cost_budget_note, title, hint, note, empty, hourly, active, add, add_party, category, category_hint, no_category, ord_title, ord_note, ord_order, ord_budget, ord_committed, ord_invoiced, ord_advances, ord_remaining, ord_new, ord_new_invoice, ord_new_advance
- ar (128): widget_cost, cost_budget_title, cost_budget_note, title, hint, note, empty, hourly, active, add, add_party, category, category_hint, no_category, ord_title, ord_note, ord_order, ord_budget, ord_committed, ord_invoiced, ord_advances, ord_new, ord_new_invoice, ord_new_advance, ord_remaining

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
- GR-7: a caller without the finance view gets no custody amounts, and the definer function only wraps the existing amounts rule (`apps/api/test/finance-hub.test.ts`)
- FINAL-H1: the order finance is derived and read only, one row per order with the remaining amount (`apps/api/test/finance-hub.test.ts`)
- order value (1054) (`apps/api/test/po-value.test.ts`)
- has po_value and po_currency on the Procurement register (`apps/api/test/po-value.test.ts`)
- hourly rates and labor totals (1840) (`apps/api/test/time-cost-rates.test.ts`)
- has the setting, the three functions and the definer-only policy (`apps/api/test/time-cost-rates.test.ts`)
- a plain user cannot read the rates (`apps/api/test/time-cost-rates.test.ts`)
- an admin saves a rate, an unknown role is refused, and the totals of an unknown site are empty (`apps/api/test/time-cost-rates.test.ts`)
- with entries of three people (`apps/api/test/time-cost-rates.test.ts`)
- a person and an admin on the application role each read only their own time entries (`apps/api/test/time-cost-rates.test.ts`)
- the totals carry exactly site_id, hours, cost and unpriced_hours, and price only the person with a rate (`apps/api/test/time-cost-rates.test.ts`)
- ENG-12 time tracking (`apps/api/test/time.test.ts`)
- is off by default: the week and an entry answer 404 (`apps/api/test/time.test.ts`)
- logs minutes, keeps them per task and day, refuses over the daily maximum, and locks a submitted week (`apps/api/test/time.test.ts`)
- a stranger without the grant sees none of the rows, and cannot decide a week (`apps/api/test/time.test.ts`)
- index reading (`apps/web/src/lib/indexReading.test.ts`)
- bands the value (`apps/web/src/lib/indexReading.test.ts`)
- uses the typed wording first, then the translation (`apps/web/src/lib/indexReading.test.ts`)
- week helpers (`apps/web/src/pages/Timesheet.test.tsx`)
- finds the first day of the week for each week start, without time zone drift (`apps/web/src/pages/Timesheet.test.tsx`)
- Timesheet (ENG-12) (`apps/web/src/pages/Timesheet.test.tsx`)
- is off by default and says where to switch it on (`apps/web/src/pages/Timesheet.test.tsx`)
- logs hours, totals the day and the week, submits, and then locks the week (`apps/web/src/pages/Timesheet.test.tsx`)
- refuses more than the daily maximum (`apps/web/src/pages/Timesheet.test.tsx`)
- Time tracking settings (ENG-12) (`apps/web/src/pages/Timesheet.test.tsx`)
- shows the switch off by default and saves it with a reason (`apps/web/src/pages/Timesheet.test.tsx`)
- Team weeks (ENG-12) (`apps/web/src/pages/Timesheet.test.tsx`)
- and 14 more

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1051_dash_index_texts/migration.sql`
- `apps/api/prisma/migrations/1052_dash_ops_cpi/migration.sql`
- `apps/api/prisma/migrations/1053_contract_value/migration.sql`
- `apps/api/prisma/migrations/1054_po_value/migration.sql`
- `apps/api/prisma/migrations/1055_equipment_cost/migration.sql`
- `apps/api/prisma/migrations/1056_budget_category/migration.sql`
- `apps/api/prisma/migrations/1062_finance_cost_view/migration.sql`
- `apps/api/prisma/migrations/1452_time_tracking/migration.sql`
- `apps/api/prisma/migrations/1840_time_cost_rates/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/dashboard/dashboard-settings.controller.ts`
- `apps/api/src/dashboard/dashboard-settings.schema.ts`
- `apps/api/src/dashboard/dashboard-settings.service.ts`
- `apps/api/src/finance-hub/finance-budget.controller.ts`
- `apps/api/src/finance-hub/finance-budget.service.ts`
- `apps/api/src/finance-hub/finance-hub.controller.ts`
- `apps/api/src/finance-hub/finance-hub.service.ts`
- `apps/api/src/finance-hub/finance-orders.service.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/api/src/time/time.controller.ts`
- `apps/api/src/time/time.service.ts`
- `apps/api/vitest.dbg.config.mts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/dashboardSettings.ts`
- `apps/web/src/api/financeHub.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/timeTracking.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/indexReading.ts`
- `apps/web/src/lib/screenSettings.ts`
- `apps/web/src/mocks/browser.ts`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.timeTracking.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/registersData.ts`
- `apps/web/src/mocks/server.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Timesheet.tsx`
- `apps/web/src/pages/dashboardCpi.tsx`
- `apps/web/src/pages/dashboardHubCards.tsx`
- `apps/web/src/pages/dashboardIndexReading.tsx`
- `apps/web/src/pages/dashboardScurve.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/FinanceBudgets.tsx`
- `apps/web/src/pages/settings/FinanceHubSettings.tsx`
- `apps/web/src/pages/settings/FinanceRates.tsx`
- `apps/web/src/pages/settings/IndexTexts.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/TimeTrackingSettings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- and 13 more
Tests:
- `apps/api/test/budget-category.test.ts`
- `apps/api/test/contract-value.test.ts`
- `apps/api/test/dashboard-cpi-card.test.ts`
- `apps/api/test/dashboard-hub-cards.test.ts`
- `apps/api/test/equipment-cost.test.ts`
- `apps/api/test/f20-dashboard-settings.test.ts`
- `apps/api/test/finance-hub.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/api/test/po-value.test.ts`
- `apps/api/test/time-cost-rates.test.ts`
- `apps/api/test/time.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/lib/indexReading.test.ts`
- `apps/web/src/pages/Timesheet.test.tsx`
- `apps/web/src/pages/dashboardCpi.test.tsx`
- `apps/web/src/pages/dashboardHubCards.test.tsx`
- `apps/web/src/pages/dashboardP2.test.tsx`
- `apps/web/src/pages/financeHub.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/FinanceRates.test.tsx`
- `apps/web/src/pages/settings/indexTexts.test.tsx`
- `apps/web/src/pages/shortageDraft.test.tsx`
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
- `docs/changelog-fragments/2026-11-29-g4-cost-card.md`
- `docs/changelog-fragments/2026-11-29-po-committed.md`
- `docs/changelog-fragments/2026-11-29-time-cost-rates.md`
- `docs/changelog-fragments/2026-11-30-finance-per-order.md`
- `docs/changelog-fragments/2026-12-01-timesheet.md`
- `docs/customer/README.md`
- `docs/ops/data-reset.md`
- `docs/reference/relations-map.md`
- `docs/spec/budget-actual-cost-advances.md`
- `docs/spec/budget-category.md`
- `docs/spec/budget-ev-weight-tree.md`
- `docs/spec/contract-value.md`
- `docs/spec/dashboard-cpi-card.md`
- `docs/spec/dashboard-hub-cards.md`
- `docs/spec/dashboard-index-reading.md`
- `docs/spec/dashboard-index-texts.md`
- `docs/spec/equipment-cost.md`
- `docs/spec/finance-hub-cpi-reading.md`
- `docs/spec/finance-per-order-controller.md`
- `docs/spec/po-committed.md`
- `docs/spec/time-cost-rates.md`
