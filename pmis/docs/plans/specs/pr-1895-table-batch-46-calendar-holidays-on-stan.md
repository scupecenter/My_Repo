# Table batch 46: Calendar holidays on StandardTable

Spec note for PR #1895, extracted from the diff against its base branch (`feat/table-batch-45`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 46: Calendar holidays on StandardTable
- Base branch: `feat/table-batch-45`
- Size: 39 files changed, 420 insertions(+), 116 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1020_finance_aging_bands.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- cal.date
- cal.name
- cal.name_ar
- cal.name_en
- cal.inline_need_name
- cal.kind
- users.status
- cal.tentative
- cal.confirmed
- cal.confirm
- common.edit
- common.remove
- cal.holidays
- cal.empty
- fhs.aging_band
- fhs.aging_band_hint
- fhs.aging_drop
- fhs.aging_add_hint
- fhs.aging_add

## Strings added (key names)
- en (12): thresholds_note, aging_days, aging_band, aging_band_hint, aging_drop, aging_add, aging_add_hint, grant, grant_title, grant_note, granted, grant_unresolved
- ar (12): thresholds_note, aging_days, aging_band, aging_band_hint, aging_drop, aging_add, aging_add_hint, grant, grant_title, grant_note, granted, grant_unresolved

## Tests added
- Access requests: one-click grant (N-045G) (`apps/web/src/components/requestAccess.test.tsx`)
- adds View on the requested module to the one profile the requester holds, then records the decision with that profile (`apps/web/src/components/requestAccess.test.tsx`)
- a requester without exactly one active profile gets no one-click grant: the dialog says to use Approve and nothing is sent (`apps/web/src/components/requestAccess.test.tsx`)
- the unopenable-modules note offers one click on its suggested profile and sends the same profile PUT (`apps/web/src/components/requestAccess.test.tsx`)
- S5: the invoice aging bands are a list of 2 to 6 bounds in Settings (`apps/web/src/pages/financeAgingBands.test.tsx`)
- adds a bound, removes one, and keeps at least two (`apps/web/src/pages/financeAgingBands.test.tsx`)
- table batches 44 to 46 use StandardTable (`apps/web/src/pages/tableBatch44.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1020_finance_aging_bands/migration.sql`
- `apps/api/src/finance-hub/finance-hub.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/components/UnopenableModulesNote.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/ContractorPerformance.tsx`
- `apps/web/src/pages/FinanceHub.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/dashboardScorecard.tsx`
- `apps/web/src/pages/settings/Calendar.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/FinanceHubSettings.tsx`
- `apps/web/src/pages/settings/Notifications.tsx`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `apps/web/src/pages/settings/RegisterStatePanel.tsx`
- `contracts/openapi.yaml`
- `db/sql/1020_finance_aging_bands.sql`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/finance-hub.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/requestAccess.test.tsx`
- `apps/web/src/pages/financeAgingBands.test.tsx`
- `apps/web/src/pages/financeHub.test.tsx`
- `apps/web/src/pages/tableBatch44.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-finance-aging-bands.md`
- `docs/changelog-fragments/2026-12-02-table-batch-46.md`
- `docs/changelog-fragments/2026-12-03-n045g-one-click-grant.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
- `docs/reference/relations-map.md`
