# feat(registers): L3 link health panel (re-land, migration 1654)

Spec note for PR #1703, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(registers): L3 link health panel (re-land, migration 1654)
- Base branch: `main`
- Size: 44 files changed, 2661 insertions(+), 11 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1113_report_company_contacts.sql, 1114_report_contact_attachments.sql, 1654_link_health.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/report-contacts (`apps/api/src/contractors/report-contacts.controller.ts`)
- PUT /settings/report-contacts (`apps/api/src/contractors/report-contacts.controller.ts`)
- GET /reports/company-contacts/options (`apps/api/src/contractors/report-contacts.controller.ts`)
- POST /reports/company-contacts/preview (`apps/api/src/contractors/report-contacts.controller.ts`)
- POST /reports/company-contacts/send (`apps/api/src/contractors/report-contacts.controller.ts`)
- POST /reports/company-contacts/preview-file (`apps/api/src/contractors/report-contacts.controller.ts`)
- GET /links/health (`apps/api/src/registers/p4c.controller.ts`)

## Contract paths added
- /registers/links/health
- /settings/report-contacts
- /reports/company-contacts/options
- /reports/company-contacts/preview
- /reports/company-contacts/preview-file
- /reports/company-contacts/send

## Schema models added
- none

## Settings keys referenced
- links.health_title
- links.health_hint
- links.health_rows
- links.health_orphans
- links.health_ok
- links.health_empty
- links.health_fix
- common.save
- settings.audited

## Strings added (key names)
- en (53): format_off, attachment_too_large, pdf_unavailable, not_a_pdf, upload_off, attachments_off, type_not_allowed, executable_refused, content_mismatch, bad_file_name, empty_file, feature_off, toggle_title, health_title, health_hint, health_orphans, health_empty, health_ok, health_fix, health_failed, health_rows, attachments_enabled, allow_upload, allow_executables, allowed_types
- ar (53): format_off, attachment_too_large, pdf_unavailable, not_a_pdf, upload_off, attachments_off, type_not_allowed, executable_refused, content_mismatch, bad_file_name, empty_file, feature_off, toggle_title, health_title, health_hint, health_orphans, health_empty, health_ok, health_fix, health_failed, health_rows, attachments_enabled, allow_upload, allow_executables, allowed_types

## Tests added
- link health (migration 1654) (`apps/api/test/register-links.test.ts`)
- counts broken and empty links per declared link with example records, for a System Admin only (`apps/api/test/register-links.test.ts`)
- reports to company contacts (`apps/api/test/report-contacts.test.ts`)
- is off by default: no contacts offered, preview and send answer 409 feature_off (`apps/api/test/report-contacts.test.ts`)
- only a System Admin reads and saves the setting; the save is audited (`apps/api/test/report-contacts.test.ts`)
- the right is view and edit of Contractors (or System Admin) (`apps/api/test/report-contacts.test.ts`)
- offers only active contacts with an email, previews the exact text, and a bad id, a contact of another company or a typed address is refused (`apps/api/test/report-contacts.test.ts`)
- with the switch on but the Mail policy internal only, the mail is suppressed as external_not_allowed; with the kind set to internal_external it is queued; each send is audited (`apps/api/test/report-contacts.test.ts`)
- the catalogue of mail kinds lists the new kind (`apps/api/test/report-contacts.test.ts`)
- attachments are off by default and the options are validated (range, closed type list, executables, at least one form) (`apps/api/test/report-contacts.test.ts`)
- the file check follows the Settings: type list, size, name, executables anywhere in the name, first bytes (`apps/api/test/report-contacts.test.ts`)
- mail_attachments keeps the stored file with its size, and the application role has no direct access (`apps/api/test/report-contacts.test.ts`)
- buildMessage with one attachment (m166, migration 1114) (`apps/api/test/smtp-attachment.test.ts`)
- a mail without a file stays a single text/plain part (`apps/api/test/smtp-attachment.test.ts`)
- a file makes it multipart/mixed: the text first, then the PDF as base64 that decodes to the same bytes (`apps/api/test/smtp-attachment.test.ts`)
- refuses an unsafe file name or type (`apps/api/test/smtp-attachment.test.ts`)
- LinkHealthPanel (L3) (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)
- shows the broken and the empty counts per link and a one-click open for each broken record (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)
- shows nothing when the caller may not read the report (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)
- reports to company contacts: off by default, saved by an admin with step-up, then preview shows the exact text and sending needs the confirm (`apps/web/src/pages/settingsScreens.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1113_report_company_contacts/migration.sql`
- `apps/api/prisma/migrations/1114_report_contact_attachments/migration.sql`
- `apps/api/prisma/migrations/1654_link_health/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/problem.ts`
- `apps/api/src/contractors/report-contacts.controller.ts`
- `apps/api/src/contractors/report-contacts.service.ts`
- `apps/api/src/mail/mail.service.ts`
- `apps/api/src/mail/smtp.ts`
- `apps/api/src/registers/p4c.controller.ts`
- `apps/api/src/registers/p4c.service.ts`
- `apps/web/src/api/client.ts`
- `apps/web/src/api/p4c.ts`
- `apps/web/src/api/reportContacts.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/CompanyScoreCard.tsx`
- `apps/web/src/components/SendReportToContact.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.p4c.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/LinkHealthPanel.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
- `apps/web/src/pages/settings/ReportContactsSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1113_report_company_contacts.sql`
- `db/sql/1114_report_contact_attachments.sql`
- `db/sql/1654_link_health.sql`
Tests:
- `apps/api/test/register-links.test.ts`
- `apps/api/test/report-contacts.test.ts`
- `apps/api/test/smtp-attachment.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/LinkHealthPanel.test.tsx`
- `apps/web/src/pages/settingsScreens.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-report-company-contacts.md`
- `docs/changelog-fragments/2026-12-01-report-contact-files.md`
- `docs/changelog-fragments/2026-12-03-l3-link-health.md`
- `docs/ops/report-company-contacts.md`
- `docs/reference/relations-map.md`
- `docs/specs/l3-link-health.md`
