# R2-12 re-land: Report Center stack + expiring public report link (of #852+#1112, migrations 1876/1847-1849/1870-1872)

Spec note for PR #1840, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R2-12 re-land: Report Center stack + expiring public report link (of #852+#1112, migrations 1876/1847-1849/1870-1872)
- Base branch: `main`
- Size: 112 files changed, 9195 insertions(+), 58 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021553_report_deliveries.sql, 202701021554_report_schedules.sql, 202701021555_report_settings.sql, 202701021556_report_alerts.sql, 202701021557_report_designs.sql, 202701021558_report_company_contacts.sql, 202701021559_report_public_share.sql, 202701021600_report_tables_least_privilege.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/reports/public-share (`apps/api/src/reports/report-shares.controller.ts`)
- PUT /settings/reports/public-share (`apps/api/src/reports/report-shares.controller.ts`)
- GET /reports/shares (`apps/api/src/reports/report-shares.controller.ts`)
- DELETE /reports/shares/:id (`apps/api/src/reports/report-shares.controller.ts`)
- POST /reports/:key/share (`apps/api/src/reports/report-shares.controller.ts`)
- GET /public/reports/:token (`apps/api/src/reports/report-shares.controller.ts`)
- GET /settings/reports (`apps/api/src/reports/reports.controller.ts`)
- PUT /settings/reports (`apps/api/src/reports/reports.controller.ts`)
- GET /settings/reports/company-contacts (`apps/api/src/reports/reports.controller.ts`)
- PUT /settings/reports/company-contacts (`apps/api/src/reports/reports.controller.ts`)
- GET /reports/library (`apps/api/src/reports/reports.controller.ts`)
- GET /reports/schedules (`apps/api/src/reports/reports.controller.ts`)
- PUT /reports/schedules (`apps/api/src/reports/reports.controller.ts`)
- DELETE /reports/schedules/:id (`apps/api/src/reports/reports.controller.ts`)
- GET /reports/designs (`apps/api/src/reports/reports.controller.ts`)
- PUT /reports/designs (`apps/api/src/reports/reports.controller.ts`)
- DELETE /reports/designs/:id (`apps/api/src/reports/reports.controller.ts`)
- GET /reports/deliveries (`apps/api/src/reports/reports.controller.ts`)
- GET /reports/deliveries/:id/snapshot (`apps/api/src/reports/reports.controller.ts`)
- POST /reports/:key/send (`apps/api/src/reports/reports.controller.ts`)
- POST /reports/:key/send-contacts (`apps/api/src/reports/reports.controller.ts`)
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
- /reports/designs
- /reports/designs/{id}
- /reports/{key}/share
- /reports/deliveries
- /reports/deliveries/{id}/snapshot
- /reports/schedules
- /reports/schedules/{id}
- /settings/reports
- /reports/shares
- /reports/shares/{id}
- /public/reports/{token}
- /reports/{key}/send-contacts
- /settings/reports/public-share
- /settings/reports/company-contacts

## Schema models added
- none

## Settings keys referenced
- reports.config
- settings.audited
- common.save
- ui.guard_settings

## Strings added (key names)
- en (1): section_data_reports
- ar (11): section_data_reports, title, late, due_today, awaiting, followed_zero, followed_one, followed_two, followed_few, followed_many, followed_other

## Tests added
- PDF engine, Arabic (`apps/api/test/pdf-arabic.test.ts`)
- is installed when the CI job requires it (`apps/api/test/pdf-arabic.test.ts`)
- renders an Arabic page with an embedded Arabic font and Arabic text (`apps/api/test/pdf-arabic.test.ts`)
- report canvas (`apps/api/test/report-canvas.test.ts`)
- keeps the order and width asked for and the full list as available_columns (`apps/api/test/report-canvas.test.ts`)
- skips unknown and repeated codes, and an empty or all-unknown canvas leaves the columns as they are (`apps/api/test/report-canvas.test.ts`)
- the schema takes at most 40 items, a code shape and three widths (`apps/api/test/report-canvas.test.ts`)
- report to company contacts (`apps/api/test/report-company-contacts.test.ts`)
- is OFF by default: the send is refused, nothing is queued, and only an admin can switch it on with a reason (`apps/api/test/report-company-contacts.test.ts`)
- ON: queues one notice with no figures and no file, logs the contact; a contact without an email is refused; OFF again refuses (`apps/api/test/report-company-contacts.test.ts`)
- report designs (`apps/api/test/report-designs.test.ts`)
- saves a private design, shares it read only, and only the owner changes or hides it (`apps/api/test/report-designs.test.ts`)
- refuses an empty name, unknown options, an unknown report and a thirty-first design (`apps/api/test/report-designs.test.ts`)
- report join (`apps/api/test/report-join.test.ts`)
- matches ignoring case and spaces, keeps unmatched left rows for left, multiplies on several matches, and prefixes right columns (`apps/api/test/report-join.test.ts`)
- inner keeps matches only; the row limit truncates; a missing key column gives null (`apps/api/test/report-join.test.ts`)
- the run route refuses a join with itself, with the ranking and with a bad shape (`apps/api/test/report-join.test.ts`)
- report layout (`apps/api/test/report-layout.test.ts`)
- adds calculated columns to rows, groups and totals; a divide by zero or a missing number is empty; unknown operands are ignored (`apps/api/test/report-layout.test.ts`)
- paints a cell by the first matching rule of its column and ignores a column the report lacks (`apps/api/test/report-layout.test.ts`)
- the PDF html carries the cell colours (`apps/api/test/report-layout.test.ts`)
- the run route accepts calc and colours, and refuses a bad one (`apps/api/test/report-layout.test.ts`)
- report html (`apps/api/test/report-pdf.test.ts`)
- escapes cell text and carries the as-of stamp, the totals and both languages (`apps/api/test/report-pdf.test.ts`)
- report pdf route (`apps/api/test/report-pdf.test.ts`)
- answers a PDF when the engine is installed, otherwise 503; an unknown report is 404 (`apps/api/test/report-pdf.test.ts`)
- the engine renders a real A4 PDF from html (`apps/api/test/report-pdf.test.ts`)
- report other formats (R7) (`apps/api/test/report-pdf.test.ts`)
- the workbook has a rows sheet and a groups sheet, and a text cell never starts a formula (`apps/api/test/report-pdf.test.ts`)
- the Word file carries the same content as the PDF html (`apps/api/test/report-pdf.test.ts`)
- the routes answer a file or 503 without the engine (png); an unknown report is 404 (`apps/api/test/report-pdf.test.ts`)
- report public share (`apps/api/test/report-public-share.test.ts`)
- is OFF by default: no link can be made, any secret answers 404, and only an admin can switch it on (a reason, 1 to 14 days) (`apps/api/test/report-public-share.test.ts`)
- ON: makes a link to the saved figures; it opens with no sign-in, never from a wrong secret; the maker revokes it; an expired link and a switch turned OFF answer 404 (`apps/api/test/report-public-share.test.ts`)
- contractor ranking report (`apps/api/test/report-ranking.test.ts`)
- is offered only with the contractors view and answers the same order as the score ranking (`apps/api/test/report-ranking.test.ts`)
- report schedules (`apps/api/test/report-schedules.test.ts`)
- saves, lists and hides a schedule; refuses bad cadence, outside recipients and other people\ (`apps/api/test/report-schedules.test.ts`)
- a due schedule runs as its owner only while the switch is ON, writes the delivery and its snapshot, and runs once (`apps/api/test/report-schedules.test.ts`)
- report alerts (`apps/api/test/report-schedules.test.ts`)
- and 49 more

## Files
Code:
- `CHANGELOG.md`
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021553_report_deliveries/migration.sql`
- `apps/api/prisma/migrations/202701021554_report_schedules/migration.sql`
- `apps/api/prisma/migrations/202701021555_report_settings/migration.sql`
- `apps/api/prisma/migrations/202701021556_report_alerts/migration.sql`
- `apps/api/prisma/migrations/202701021557_report_designs/migration.sql`
- `apps/api/prisma/migrations/202701021558_report_company_contacts/migration.sql`
- `apps/api/prisma/migrations/202701021559_report_public_share/migration.sql`
- `apps/api/prisma/migrations/202701021600_report_tables_least_privilege/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/pdf/pdf.module.ts`
- `apps/api/src/pdf/pdf.service.ts`
- `apps/api/src/reports/report-catalogue.ts`
- `apps/api/src/reports/report-designs.service.ts`
- `apps/api/src/reports/report-html.ts`
- `apps/api/src/reports/report-join.ts`
- `apps/api/src/reports/report-layout.ts`
- `apps/api/src/reports/report-schedules.service.ts`
- `apps/api/src/reports/report-shares.controller.ts`
- `apps/api/src/reports/report-shares.service.ts`
- `apps/api/src/reports/report-sort.ts`
- `apps/api/src/reports/report-xlsx.ts`
- `apps/api/src/reports/reports.controller.ts`
- `apps/api/src/reports/reports.service.ts`
- `apps/api/vitest.pdf.mts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/client.ts`
- `apps/web/src/api/reports.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/CompanyContactsPicker.tsx`
- `apps/web/src/components/RecipientPicker.tsx`
- `apps/web/src/components/ReportCanvasPanel.tsx`
- `apps/web/src/components/ReportDeliveryLog.tsx`
- `apps/web/src/components/ReportDesignsPanel.tsx`
- `apps/web/src/components/ReportLayoutPanel.tsx`
- `apps/web/src/components/ReportSchedulePanel.tsx`
- `apps/web/src/components/ReportSendDialog.tsx`
- `apps/web/src/components/ReportShareDialog.tsx`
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
- `contracts/openapi.yaml`
- `db/sql/202701021553_report_deliveries.sql`
- `db/sql/202701021554_report_schedules.sql`
- `db/sql/202701021555_report_settings.sql`
- `db/sql/202701021556_report_alerts.sql`
- `db/sql/202701021557_report_designs.sql`
- `db/sql/202701021558_report_company_contacts.sql`
- `db/sql/202701021559_report_public_share.sql`
- `db/sql/202701021600_report_tables_least_privilege.sql`
- `db/sql/app_grants.sql`
- `tools/install/README.md`
- and 1 more
Tests:
- `apps/api/test/pdf-arabic.test.ts`
- `apps/api/test/report-canvas.test.ts`
- `apps/api/test/report-company-contacts.test.ts`
- `apps/api/test/report-designs.test.ts`
- `apps/api/test/report-join.test.ts`
- `apps/api/test/report-layout.test.ts`
- `apps/api/test/report-pdf.test.ts`
- `apps/api/test/report-public-share.test.ts`
- `apps/api/test/report-ranking.test.ts`
- `apps/api/test/report-schedules.test.ts`
- `apps/api/test/report-send.test.ts`
- `apps/api/test/report-settings.test.ts`
- `apps/api/test/report-sort.test.ts`
- `apps/api/test/report-tables-privilege.test.ts`
- `apps/api/test/reports.test.ts`
- `apps/api/test/settings-screens.test.ts`
- `apps/web/e2e/report-center.spec.ts`
- `apps/web/e2e/reportCompanyContacts.spec.ts`
- `apps/web/src/components/CompanyContactsPicker.test.tsx`
- `apps/web/src/pages/ReportCenter.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/ReportsSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-p8-pdf-arabic.md`
- `docs/changelog-fragments/2026-11-29-report-public-share.md`
- `docs/changelog-fragments/2026-11-30-pr646-report-center-spec.md`
- `docs/changelog-fragments/2026-11-30-pr665-report-center.md`
- `docs/changelog-fragments/2026-11-30-pr672-report-center.md`
- `docs/changelog-fragments/2026-11-30-pr680-report-center.md`
- `docs/changelog-fragments/2026-11-30-pr852-report-center.md`
- `docs/changelog-fragments/2026-12-01-report-center-canvas.md`
- `docs/changelog-fragments/2026-12-01-report-center-join.md`
- `docs/changelog-fragments/2026-12-01-report-center-r2-sources.md`
- `docs/changelog-fragments/2026-12-01-report-center-r3-designs.md`
- `docs/changelog-fragments/2026-12-01-report-center-r4-calc.md`
- `docs/changelog-fragments/2026-12-01-report-center-r5-drilldown.md`
- `docs/changelog-fragments/2026-12-01-report-center-r7-formats.md`
- `docs/changelog-fragments/2026-12-01-report-center-r9-alert.md`
- `docs/changelog-fragments/2026-12-02-report-sort-pickers.md`
- `docs/changelog-fragments/2026-12-03-rc-join.md`
- `docs/changelog-fragments/2026-12-03-rc-r2-sources.md`
- `docs/changelog-fragments/2026-12-03-rpt-16-report-tables.md`
- `docs/customer/README.md`
- `docs/customer/report-company-contacts.md`
- `docs/reference/relations-map.md`
- `docs/spec/rpt-16-report-tables-least-privilege.md`
