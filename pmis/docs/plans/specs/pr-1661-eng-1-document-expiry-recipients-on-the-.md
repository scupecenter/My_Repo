# ENG-1: document expiry recipients on the REN-1 rule

Spec note for PR #1661, extracted from the diff against its base branch (`feat/eng1-expiry-kinds`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-1: document expiry recipients on the REN-1 rule
- Base branch: `feat/eng1-expiry-kinds`
- Size: 15 files changed, 314 insertions(+), 13 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1610_document_expiry_recipients.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (5): recipients, rec_matrix, rec_responsible, rec_both, recipients_note
- ar (5): recipients, rec_matrix, rec_responsible, rec_both, recipients_note

## Tests added
- recipients (migration 1610): a task slot still goes to the task holder for every rule, and a bad value counts as matrix (`apps/api/test/doc-expiry.test.ts`)
- recipients (migration 1610): a register slot goes to the Matrix holders, the uploader of the current file, or both, only to people with access (`apps/api/test/doc-expiry.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1610_document_expiry_recipients/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/settings/expiry-documents.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/settingsData.ts`
- `apps/web/src/pages/settings/ExpiryDocuments.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1610_document_expiry_recipients.sql`
Tests:
- `apps/api/test/doc-expiry.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-document-expiry-recipients.md`
