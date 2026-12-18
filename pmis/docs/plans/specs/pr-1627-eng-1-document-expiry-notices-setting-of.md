# ENG-1: document expiry notices (setting, off by default)

Spec note for PR #1627, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-1: document expiry notices (setting, off by default)
- Base branch: `main`
- Size: 23 files changed, 1172 insertions(+), 119 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1590_document_expiry_alerts.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /expiry/documents (`apps/api/src/settings/expiry-documents.controller.ts`)
- PUT /expiry/documents (`apps/api/src/settings/expiry-documents.controller.ts`)

## Contract paths added
- /settings/expiry/documents

## Schema models added
- none

## Settings keys referenced
- ui.guard_settings
- common.save
- settings.audited

## Strings added (key names)
- en (10): section_alerts_documents-expiry, title, note, enabled, lead, repeat, repeat_note, types, no_types, confirm_note
- ar (10): section_alerts_documents-expiry, title, note, enabled, lead, repeat, repeat_note, types, no_types, confirm_note

## Tests added
- doc_expiry_notify (`apps/api/test/doc-expiry.test.ts`)
- is off by default and sends nothing while it is off (`apps/api/test/doc-expiry.test.ts`)
- notices the task holder once per lead step and ignores slots that do not qualify (`apps/api/test/doc-expiry.test.ts`)
- sends the expired notice only when repeat_days is set, and again after that many days (`apps/api/test/doc-expiry.test.ts`)
- falls back to the System Admins when the slot has no holder (`apps/api/test/doc-expiry.test.ts`)
- document expiry notices: off by default, validated, saved with step-up, read by everyone, written by a System Admin only (`apps/web/src/pages/settingsScreens.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1590_document_expiry_alerts/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/settings/expiry-documents.controller.ts`
- `apps/api/src/settings/expiry-documents.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/settingsData.ts`
- `apps/web/src/pages/settings/ExpiryDocuments.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1590_document_expiry_alerts.sql`
Tests:
- `apps/api/test/doc-expiry.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settingsScreens.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-document-expiry.md`
- `docs/reference/relations-map.md`
