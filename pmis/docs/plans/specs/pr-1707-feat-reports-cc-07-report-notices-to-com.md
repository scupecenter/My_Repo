# feat(reports): CC-07 report notices to company contacts (re-land, migration 1820)

Spec note for PR #1707, extracted from the diff against its base branch (`feat/report-canvas-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(reports): CC-07 report notices to company contacts (re-land, migration 1820)
- Base branch: `feat/report-canvas-v2`
- Size: 32 files changed, 1248 insertions(+), 39 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021812_report_company_contacts.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/reports/company-contacts (`apps/api/src/reports/reports.controller.ts`)
- PUT /settings/reports/company-contacts (`apps/api/src/reports/reports.controller.ts`)
- POST /reports/:key/send-contacts (`apps/api/src/reports/reports.controller.ts`)

## Contract paths added
- /reports/{key}/send-contacts
- /settings/reports/company-contacts

## Schema models added
- none

## Settings keys referenced
- settings.audited

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- report to company contacts (`apps/api/test/report-company-contacts.test.ts`)
- is OFF by default: the send is refused, nothing is queued, and only an admin can switch it on with a reason (`apps/api/test/report-company-contacts.test.ts`)
- ON: queues one notice with no figures and no file, logs the contact; a contact without an email is refused; OFF again refuses (`apps/api/test/report-company-contacts.test.ts`)
- report company contacts: OFF by default, switch in Settings (${c.locale}/${c.theme}) (`apps/web/e2e/reportCompanyContacts.spec.ts`)
- company contacts picker (`apps/web/src/components/CompanyContactsPicker.test.tsx`)
- shows why it is shut while the switch is OFF, and the server refuses a send (`apps/web/src/components/CompanyContactsPicker.test.tsx`)
- lists the contacts of a company once the switch is ON and picks one (`apps/web/src/components/CompanyContactsPicker.test.tsx`)
- the company contacts switch starts OFF, and turning it on asks for a reason (`apps/web/src/pages/settings/ReportsSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/202701021812_report_company_contacts/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/reports/report-schedules.service.ts`
- `apps/api/src/reports/reports.controller.ts`
- `apps/api/src/reports/reports.service.ts`
- `apps/web/src/api/reports.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/CompanyContactsPicker.tsx`
- `apps/web/src/components/ReportDeliveryLog.tsx`
- `apps/web/src/components/ReportSchedulePanel.tsx`
- `apps/web/src/components/ReportSendDialog.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.reports.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/ReportsSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/202701021812_report_company_contacts.sql`
Tests:
- `apps/api/test/report-company-contacts.test.ts`
- `apps/web/e2e/reportCompanyContacts.spec.ts`
- `apps/web/src/components/CompanyContactsPicker.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/ReportsSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-pr852-report-center.md`
- `docs/customer/README.md`
- `docs/customer/report-company-contacts.md`
- `docs/reference/relations-map.md`
