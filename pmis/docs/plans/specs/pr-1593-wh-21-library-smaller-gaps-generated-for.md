# WH-21: Library smaller gaps (generated forms and templates in the index, sha256 verify, related records, one column source)

Spec note for PR #1593, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-21: Library smaller gaps (generated forms and templates in the index, sha256 verify, related records, one column source)
- Base branch: `main`
- Size: 26 files changed, 685 insertions(+), 28 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1525_document_text_generated.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /files/:id/verify (`apps/api/src/documents/documents.controller.ts`)

## Contract paths added
- /files/{file_id}/verify

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (8): verify, verify_hint, verify_match, verify_mismatch, verify_unverifiable, verify_failed, warehouse_movement, generated_document
- ar (8): verify, verify_hint, verify_match, verify_mismatch, verify_unverifiable, verify_failed, warehouse_movement, generated_document

## Tests added
- WH-21: generated forms, templates and the verify action (`apps/api/test/document-text.test.ts`)
- extractHtmlText strips markup and entities and reports empty (`apps/api/test/document-text.test.ts`)
- indexes a template and a generated form into the same search, gates the content on the documents right, and enforces one source (`apps/api/test/document-text.test.ts`)
- verify answers unverifiable without an envelope, 404 outside the regions, and writes an audit row (`apps/api/test/document-text.test.ts`)
- verify the stored bytes of a document (WH-21) (`apps/web/src/components/docslotsVerify.test.tsx`)
- the verify action calls the endpoint and reports the verdict (`apps/web/src/components/docslotsVerify.test.tsx`)
- a mismatch is reported as an error (`apps/web/src/components/docslotsVerify.test.tsx`)
- document-columns (`apps/web/src/components/document-columns.test.ts`)
- every shared column id resolves a label in English and Arabic (`apps/web/src/components/document-columns.test.ts`)
- view-only columns are not claimed by the shared source (`apps/web/src/components/document-columns.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1525_document_text_generated/migration.sql`
- `apps/api/src/documents/document-text.service.ts`
- `apps/api/src/documents/documents.controller.ts`
- `apps/api/src/documents/documents.service.ts`
- `apps/api/src/documents/text-extract.ts`
- `apps/api/src/relations/entity-related.service.ts`
- `apps/api/src/search/search.service.ts`
- `apps/web/src/api/documents.ts`
- `apps/web/src/api/entityRelated.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/components/document-columns.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/library/Archive.tsx`
- `contracts/openapi.yaml`
- `db/sql/1525_document_text_generated.sql`
Tests:
- `apps/api/test/document-text.test.ts`
- `apps/web/src/components/docslotsVerify.test.tsx`
- `apps/web/src/components/document-columns.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-wh21-library-gaps.md`
- `docs/specs/wh-21-library-gaps.md`
