# feat(web): shared currency formatter for money on screen (LYD, display only)

Spec note for PR #1384, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): shared currency formatter for money on screen (LYD, display only)
- Base branch: `main`
- Size: 48 files changed, 1011 insertions(+), 116 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1417_money_columns_currency.sql, 2779_org_currency.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/org-currency (`apps/api/src/org-currency/org-currency.controller.ts`)
- PUT /settings/org-currency (`apps/api/src/org-currency/org-currency.controller.ts`)

## Contract paths added
- /settings/org-currency

## Schema models added
- none

## Settings keys referenced
- common.save
- common.cancel
- ui.guard_settings
- settings.audited
- regcols.currency
- regcols.currency_invalid

## Strings added (key names)
- en (20): title, note, code, code_hint, position, pos_locale, pos_before, pos_after, invalid, sample, updated, budget_note, finance_approved, finance_disbursed, finance_returned, finance_open_disbursed, finance_on_done, finance_on_open, currency, currency_invalid
- ar (20): title, note, code, code_hint, position, pos_locale, pos_before, pos_after, invalid, sample, updated, budget_note, finance_approved, finance_disbursed, finance_returned, finance_open_disbursed, finance_on_done, finance_on_open, currency, currency_invalid

## Tests added
- organisation currency (`apps/api/test/org-currency.test.ts`)
- the default is the former literal and the SQL default and mirror match (`apps/api/test/org-currency.test.ts`)
- takes a valid value, ignores an invalid one, and resets (`apps/api/test/org-currency.test.ts`)
- the PUT body is strict (`apps/api/test/org-currency.test.ts`)
- currency display: the finance hub budget shows the shared LYD format (${locale}) (`apps/web/e2e/currency-format.spec.ts`)
- 0956: a number column that names its currency shows the shared currency format (`apps/web/src/components/FieldValue.test.tsx`)
- a plain number column keeps its plain text (no currency named) (`apps/web/src/components/FieldValue.test.tsx`)
- truncation guard: a currency cell keeps the full amount on hover/focus (title) when it ellipsizes (`apps/web/src/components/FieldValue.test.tsx`)
- export regression: the CSV (plain) cell of a currency column stays the raw number, no locale text (`apps/web/src/components/FieldValue.test.tsx`)
- renders a visible balance through the shared currency formatter (`apps/web/src/components/assignment.test.tsx`)
- fmtMoney (shared currency formatter) (`apps/web/src/lib/money.test.ts`)
- English: the LYD code before a grouped amount, no forced decimals on whole dinars (`apps/web/src/lib/money.test.ts`)
- Arabic: the د.ل mark with grouped Latin digits, like the dates of the screen (`apps/web/src/lib/money.test.ts`)
- keeps up to 3 decimals (LYD has 3 minor units) and never pads (`apps/web/src/lib/money.test.ts`)
- follows the dashboard number setting when a caller passes it (Arabic-Indic digits, grouping off) (`apps/web/src/lib/money.test.ts`)
- formats negative amounts (a settlement balance can be owed back) (`apps/web/src/lib/money.test.ts`)
- Organisation currency (Settings > Screens > Finance hub) (`apps/web/src/pages/settings/OrgCurrencySettings.test.tsx`)
- the money formatter follows the organisation currency and falls back to LYD (`apps/web/src/pages/settings/OrgCurrencySettings.test.tsx`)
- starts at LYD and saves a change with a reason (`apps/web/src/pages/settings/OrgCurrencySettings.test.tsx`)
- the server refuses a bad code, a bad position, a missing reason and a stale version (`apps/web/src/pages/settings/OrgCurrencySettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1417_money_columns_currency/migration.sql`
- `apps/api/prisma/migrations/2779_org_currency/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/finance-hub/finance-controls.service.ts`
- `apps/api/src/finance-hub/finance-hub.service.ts`
- `apps/api/src/org-currency/org-currency.controller.ts`
- `apps/api/src/org-currency/org-currency.schema.ts`
- `apps/api/src/org-currency/org-currency.service.ts`
- `apps/api/src/org-currency/org-currency.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/orgCurrency.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/AssignmentPanels.tsx`
- `apps/web/src/components/FieldTripSection.tsx`
- `apps/web/src/components/FieldValue.tsx`
- `apps/web/src/components/RegisterFields.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/money.ts`
- `apps/web/src/lib/orgCurrency.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/registersData.ts`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/dashboardFinance.tsx`
- `apps/web/src/pages/settings/OrgCurrencySettings.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1417_money_columns_currency.sql`
- `db/sql/2779_org_currency.sql`
Tests:
- `apps/api/test/org-currency.test.ts`
- `apps/api/test/register-columns.test.ts`
- `apps/web/e2e/currency-format.spec.ts`
- `apps/web/src/components/FieldValue.test.tsx`
- `apps/web/src/components/assignment.test.tsx`
- `apps/web/src/lib/money.test.ts`
- `apps/web/src/pages/dashboardFinance.test.tsx`
- `apps/web/src/pages/financeHub.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/OrgCurrencySettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-currency-format.md`
- `docs/changelog-fragments/2026-12-03-org-currency.md`
- `docs/specs/d19-org-currency.md`
