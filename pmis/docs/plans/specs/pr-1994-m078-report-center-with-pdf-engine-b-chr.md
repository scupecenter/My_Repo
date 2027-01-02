# m078 Report Center with PDF engine B (Chromium)

Spec note for PR #1994, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: m078 Report Center with PDF engine B (Chromium)
- Base branch: `main`
- Size: 46 files changed, 2958 insertions(+), 18 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 895_report_deliveries.sql, 896_report_schedules.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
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

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (10): title, late, due_today, awaiting, followed_zero, followed_one, followed_two, followed_few, followed_many, followed_other

## Tests added
- PDF engine, Arabic (`apps/api/test/pdf-arabic.test.ts`)
- is installed when the CI job requires it (`apps/api/test/pdf-arabic.test.ts`)
- renders an Arabic page with an embedded Arabic font and Arabic text (`apps/api/test/pdf-arabic.test.ts`)
- report html (`apps/api/test/report-pdf.test.ts`)
- escapes cell text and carries the as-of stamp, the totals and both languages (`apps/api/test/report-pdf.test.ts`)
- report pdf route (`apps/api/test/report-pdf.test.ts`)
- answers a PDF when the engine is installed, otherwise 503; an unknown report is 404 (`apps/api/test/report-pdf.test.ts`)
- the engine renders a real A4 PDF from html (`apps/api/test/report-pdf.test.ts`)
- report schedules (`apps/api/test/report-schedules.test.ts`)
- saves, lists and hides a schedule; refuses bad cadence, outside recipients and other people\ (`apps/api/test/report-schedules.test.ts`)
- a due schedule runs as its owner only while the switch is ON, writes the delivery and its snapshot, and runs once (`apps/api/test/report-schedules.test.ts`)
- report send (`apps/api/test/report-send.test.ts`)
- queues one text mail per recipient with no data in it, logs the delivery and saves the snapshot (`apps/api/test/report-send.test.ts`)
- refuses no recipients, an unknown user and an unknown report (`apps/api/test/report-send.test.ts`)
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

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021525_report_deliveries/migration.sql`
- `apps/api/prisma/migrations/202701021526_report_schedules/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/pdf/pdf.module.ts`
- `apps/api/src/reports/report-catalogue.ts`
- `apps/api/src/reports/report-html.ts`
- `apps/api/src/reports/report-schedules.service.ts`
- `apps/api/src/reports/reports.controller.ts`
- `apps/api/src/reports/reports.service.ts`
- `apps/api/vitest.pdf.mts`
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
- `contracts/openapi.yaml`
- `db/sql/895_report_deliveries.sql`
- `db/sql/896_report_schedules.sql`
- `tools/install/README.md`
- `tools/install/install-chromium.sh`
Tests:
- `apps/api/test/pdf-arabic.test.ts`
- `apps/api/test/report-pdf.test.ts`
- `apps/api/test/report-schedules.test.ts`
- `apps/api/test/report-send.test.ts`
- `apps/api/test/reports.test.ts`
- `apps/api/test/settings-screens.test.ts`
- `apps/web/e2e/report-center.spec.ts`
- `apps/web/src/pages/ReportCenter.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-p8-pdf-arabic.md`
- `docs/changelog-fragments/2026-11-30-pr665-report-center.md`
- `docs/changelog-fragments/2026-11-30-pr672-report-center.md`
- `docs/reference/relations-map.md`
