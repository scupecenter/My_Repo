# Report Center base re-landed on main (library, page, PDF, send, schedules, settings, ranking)

Spec note for PR #1684, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Report Center base re-landed on main (library, page, PDF, send, schedules, settings, ranking)
- Base branch: `main`
- Size: 52 files changed, 3814 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021430_report_deliveries.sql, 202701021431_report_schedules.sql, 202701021432_report_settings.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/reports (`apps/api/src/reports/reports.controller.ts`)
- PUT /settings/reports (`apps/api/src/reports/reports.controller.ts`)
- GET /reports/library (`apps/api/src/reports/reports.controller.ts`)
- GET /reports/schedules (`apps/api/src/reports/reports.controller.ts`)
- PUT /reports/schedules (`apps/api/src/reports/reports.controller.ts`)
- DELETE /reports/schedules/:id (`apps/api/src/reports/reports.controller.ts`)
- GET /reports/deliveries (`apps/api/src/reports/reports.controller.ts`)
- GET /reports/deliveries/:id/snapshot (`apps/api/src/reports/reports.controller.ts`)
- POST /reports/:key/send (`apps/api/src/reports/reports.controller.ts`)
- POST /reports/:key/run (`apps/api/src/reports/reports.controller.ts`)
- POST /reports/:key/pdf (`apps/api/src/reports/reports.controller.ts`)

## Contract paths added
- /reports/library
- /reports/{key}/run
- /reports/{key}/pdf
- /reports/{key}/send
- /reports/deliveries
- /reports/deliveries/{id}/snapshot
- /reports/schedules
- /reports/schedules/{id}
- /settings/reports

## Schema models added
- none

## Settings keys referenced
- reports.config
- common.save
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (1): section_data_reports
- ar (1): section_data_reports

## Tests added
- report html (`apps/api/test/report-pdf.test.ts`)
- escapes cell text and carries the as-of stamp, the totals and both languages (`apps/api/test/report-pdf.test.ts`)
- report pdf route (`apps/api/test/report-pdf.test.ts`)
- answers a PDF when the engine is installed, otherwise 503; an unknown report is 404 (`apps/api/test/report-pdf.test.ts`)
- the engine renders a real A4 PDF from html (`apps/api/test/report-pdf.test.ts`)
- contractor ranking report (`apps/api/test/report-ranking.test.ts`)
- is offered only with the contractors view and answers the same order as the score ranking (`apps/api/test/report-ranking.test.ts`)
- report schedules (`apps/api/test/report-schedules.test.ts`)
- saves, lists and hides a schedule; refuses bad cadence, outside recipients and other people\ (`apps/api/test/report-schedules.test.ts`)
- a due schedule runs as its owner only while the switch is ON, writes the delivery and its snapshot, and runs once (`apps/api/test/report-schedules.test.ts`)
- report send (`apps/api/test/report-send.test.ts`)
- queues one text mail per recipient with no data in it, logs the delivery and saves the snapshot (`apps/api/test/report-send.test.ts`)
- refuses no recipients, an unknown user and an unknown report (`apps/api/test/report-send.test.ts`)
- report settings (`apps/api/test/report-settings.test.ts`)
- starts with today\ (`apps/api/test/report-settings.test.ts`)
- a hidden report leaves the library and cannot be run; the row limit caps a run; a role without PDF gets 403 (`apps/api/test/report-settings.test.ts`)
- report library and run (`apps/api/test/reports.test.ts`)
- the library lists ready reports with their groups (`apps/api/test/reports.test.ts`)
- a run carries the as-of stamp and consistent groups and totals (`apps/api/test/reports.test.ts`)
- an unknown report is 404 and a bad body is 422 (`apps/api/test/reports.test.ts`)
- a caller with no grants sees an empty library and cannot run (`apps/api/test/reports.test.ts`)
- report center: run a ready report, as-of stamp, display modes (${c.locale}/${c.theme}) (`apps/web/e2e/report-center.spec.ts`)
- Report Center (`apps/web/src/pages/ReportCenter.test.tsx`)
- runs a report, shows the as-of stamp and groups with totals, and switches display (`apps/web/src/pages/ReportCenter.test.tsx`)
- sends to a picked system user, shows it in the delivery log and opens the saved figures (`apps/web/src/pages/ReportCenter.test.tsx`)
- schedules the report to a picked system user, lists it and removes it (`apps/web/src/pages/ReportCenter.test.tsx`)
- the CSV starts with the as-of line and quotes cells (`apps/web/src/pages/ReportCenter.test.tsx`)
- Settings > Reports (`apps/web/src/pages/settings/ReportsSettings.test.tsx`)
- shows the defaults, refuses a row limit out of range, saves with a reason and keeps the report hidden (`apps/web/src/pages/settings/ReportsSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021430_report_deliveries/migration.sql`
- `apps/api/prisma/migrations/202701021431_report_schedules/migration.sql`
- `apps/api/prisma/migrations/202701021432_report_settings/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/pdf/pdf.module.ts`
- `apps/api/src/reports/report-catalogue.ts`
- `apps/api/src/reports/report-html.ts`
- `apps/api/src/reports/report-schedules.service.ts`
- `apps/api/src/reports/reports.controller.ts`
- `apps/api/src/reports/reports.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/client.ts`
- `apps/web/src/api/reports.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RecipientPicker.tsx`
- `apps/web/src/components/ReportDeliveryLog.tsx`
- `apps/web/src/components/ReportSchedulePanel.tsx`
- `apps/web/src/components/ReportSendDialog.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/browser.ts`
- `apps/web/src/mocks/handlers.reports.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/server.ts`
- `apps/web/src/pages/ReportBuilder.tsx`
- `apps/web/src/pages/ReportCenter.tsx`
- `apps/web/src/pages/settings/ReportsSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/202701021430_report_deliveries.sql`
- `db/sql/202701021431_report_schedules.sql`
- `db/sql/202701021432_report_settings.sql`
- `tools/install/README.md`
- `tools/install/install-chromium.sh`
Tests:
- `apps/api/test/report-pdf.test.ts`
- `apps/api/test/report-ranking.test.ts`
- `apps/api/test/report-schedules.test.ts`
- `apps/api/test/report-send.test.ts`
- `apps/api/test/report-settings.test.ts`
- `apps/api/test/reports.test.ts`
- `apps/api/test/settings-screens.test.ts`
- `apps/web/e2e/report-center.spec.ts`
- `apps/web/src/pages/ReportCenter.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/ReportsSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-pr646-report-center-spec.md`
- `docs/changelog-fragments/2026-11-30-pr680-report-center.md`
- `docs/customer/report-center.md`
- `docs/reference/relations-map.md`
