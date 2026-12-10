# feat(registers): L3 link health panel (re-land, migration 1654)

Spec note for PR #1703, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(registers): L3 link health panel (re-land, migration 1654)
- Base branch: `main`
- Size: 44 files changed, 2661 insertions(+), 11 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1654_link_health.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /links/health (`apps/api/src/registers/p4c.controller.ts`)

## Contract paths added
- /registers/links/health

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
- LinkHealthPanel (L3) (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)
- shows the broken and the empty counts per link and a one-click open for each broken record (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)
- shows nothing when the caller may not read the report (`apps/web/src/pages/settings/LinkHealthPanel.test.tsx`)
- reports to company contacts: off by default, saved by an admin with step-up, then preview shows the exact text and sending needs the confirm (`apps/web/src/pages/settingsScreens.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1654_link_health/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/common/problem.ts`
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
- `db/sql/1654_link_health.sql`
Tests:
- `apps/api/test/register-links.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/LinkHealthPanel.test.tsx`
- `apps/web/src/pages/settingsScreens.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-l3-link-health.md`
- `docs/reference/relations-map.md`
- `docs/specs/l3-link-health.md`
