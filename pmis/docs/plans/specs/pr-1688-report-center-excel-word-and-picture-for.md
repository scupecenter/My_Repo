# Report Center: Excel, Word and picture formats (R7)

Spec note for PR #1688, extracted from the diff against its base branch (`feat/report-drilldown-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Report Center: Excel, Word and picture formats (R7)
- Base branch: `feat/report-drilldown-v2`
- Size: 63 files changed, 4399 insertions(+), 33 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021753_report_deliveries.sql, 202701021754_report_schedules.sql, 202701021755_report_settings.sql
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
- POST /reports/:key/xlsx (`apps/api/src/reports/reports.controller.ts`)
- POST /reports/:key/docx (`apps/api/src/reports/reports.controller.ts`)
- POST /reports/:key/png (`apps/api/src/reports/reports.controller.ts`)

## Contract paths added
- /reports/library
- /reports/{key}/run
- /reports/{key}/pdf
- /reports/{key}/xlsx
- /reports/{key}/docx
- /reports/{key}/png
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
- en (6): grant, grant_title, grant_note, granted, section_data_reports, grant_unresolved
- ar (6): grant, grant_title, grant_note, granted, section_data_reports, grant_unresolved

## Tests added
- report html (`apps/api/test/report-pdf.test.ts`)
- escapes cell text and carries the as-of stamp, the totals and both languages (`apps/api/test/report-pdf.test.ts`)
- report pdf route (`apps/api/test/report-pdf.test.ts`)
- answers a PDF when the engine is installed, otherwise 503; an unknown report is 404 (`apps/api/test/report-pdf.test.ts`)
- the engine renders a real A4 PDF from html (`apps/api/test/report-pdf.test.ts`)
- report other formats (R7) (`apps/api/test/report-pdf.test.ts`)
- the workbook has a rows sheet and a groups sheet, and a text cell never starts a formula (`apps/api/test/report-pdf.test.ts`)
- the Word file carries the same content as the PDF html (`apps/api/test/report-pdf.test.ts`)
- the routes answer a file or 503 without the engine (png); an unknown report is 404 (`apps/api/test/report-pdf.test.ts`)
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
- Access requests: one-click grant (N-045G) (`apps/web/src/components/requestAccess.test.tsx`)
- adds View on the requested module to the one profile the requester holds, then records the decision with that profile (`apps/web/src/components/requestAccess.test.tsx`)
- a requester without exactly one active profile gets no one-click grant: the dialog says to use Approve and nothing is sent (`apps/web/src/components/requestAccess.test.tsx`)
- the unopenable-modules note offers one click on its suggested profile and sends the same profile PUT (`apps/web/src/components/requestAccess.test.tsx`)
- Report Center (`apps/web/src/pages/ReportCenter.test.tsx`)
- runs a report, shows the as-of stamp and groups with totals, and switches display (`apps/web/src/pages/ReportCenter.test.tsx`)
- opens the record behind a row (drill-down) from the table (`apps/web/src/pages/ReportCenter.test.tsx`)
- sends to a picked system user, shows it in the delivery log and opens the saved figures (`apps/web/src/pages/ReportCenter.test.tsx`)
- schedules the report to a picked system user, lists it and removes it (`apps/web/src/pages/ReportCenter.test.tsx`)
- the CSV starts with the as-of line and quotes cells (`apps/web/src/pages/ReportCenter.test.tsx`)
- Settings > Reports (`apps/web/src/pages/settings/ReportsSettings.test.tsx`)
- shows the defaults, refuses a row limit out of range, saves with a reason and keeps the report hidden (`apps/web/src/pages/settings/ReportsSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021753_report_deliveries/migration.sql`
- `apps/api/prisma/migrations/202701021754_report_schedules/migration.sql`
- `apps/api/prisma/migrations/202701021755_report_settings/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/pdf/pdf.module.ts`
- `apps/api/src/pdf/pdf.service.ts`
- `apps/api/src/reports/report-catalogue.ts`
- `apps/api/src/reports/report-html.ts`
- `apps/api/src/reports/report-schedules.service.ts`
- `apps/api/src/reports/report-xlsx.ts`
- `apps/api/src/reports/reports.controller.ts`
- `apps/api/src/reports/reports.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/client.ts`
- `apps/web/src/api/reports.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/RecipientPicker.tsx`
- `apps/web/src/components/ReportDeliveryLog.tsx`
- `apps/web/src/components/ReportSchedulePanel.tsx`
- `apps/web/src/components/ReportSendDialog.tsx`
- `apps/web/src/components/UnopenableModulesNote.tsx`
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
- `db/sql/202701021753_report_deliveries.sql`
- `db/sql/202701021754_report_schedules.sql`
- `db/sql/202701021755_report_settings.sql`
- `tools/install/README.md`
- `tools/install/install-chromium.sh`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/report-pdf.test.ts`
- `apps/api/test/report-ranking.test.ts`
- `apps/api/test/report-schedules.test.ts`
- `apps/api/test/report-send.test.ts`
- `apps/api/test/report-settings.test.ts`
- `apps/api/test/reports.test.ts`
- `apps/api/test/settings-screens.test.ts`
- `apps/web/e2e/report-center.spec.ts`
- `apps/web/src/components/requestAccess.test.tsx`
- `apps/web/src/pages/ReportCenter.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/ReportsSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-pr646-report-center-spec.md`
- `docs/changelog-fragments/2026-11-30-pr680-report-center.md`
- `docs/changelog-fragments/2026-12-03-n045g-one-click-grant.md`
- `docs/changelog-fragments/2026-12-03-rc-r5-drilldown.md`
- `docs/changelog-fragments/2026-12-03-rc-r7-formats.md`
- `docs/changelog-fragments/2026-12-04-field-trips-test-dates.md`
- `docs/reference/relations-map.md`
