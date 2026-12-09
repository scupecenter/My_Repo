# feat: inline edit of a file capture date in the documents list (E5 part 2, 0974)

Spec note for PR #1145, extracted from the diff against its base branch (`feat/e5-inline-edit`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: inline edit of a file capture date in the documents list (E5 part 2, 0974)
- Base branch: `feat/e5-inline-edit`
- Size: 25 files changed, 513 insertions(+), 7 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0974_file_capture_edit.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PATCH /files/:id/capture (`apps/api/src/documents/documents.controller.ts`)

## Contract paths added
- /files/{file_id}/capture

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (4): c_captured, capture_unknown, hint, value
- ar (4): c_captured, capture_unknown, hint, value

## Tests added
- Documents list: inline edit of the capture date (E5, 0974) (`apps/web/src/pages/documentsCapture.test.tsx`)
- edits the capture date in place with a reason, and marks it unknown with an empty value (`apps/web/src/pages/documentsCapture.test.tsx`)
- Warehouse items inline edit (E5) (`apps/web/src/pages/warehouseInline.test.tsx`)
- edits the category in place with a reason, and asks for the reason first (`apps/web/src/pages/warehouseInline.test.tsx`)
- cancels with Escape and saves nothing (`apps/web/src/pages/warehouseInline.test.tsx`)

## Files
Code:
- `CHANGELOG.md`
- `HANDOVER.md`
- `apps/api/prisma/migrations/0974_file_capture_edit/migration.sql`
- `apps/api/src/documents/documents.controller.ts`
- `apps/api/src/documents/documents.service.ts`
- `apps/web/src/api/documents.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/InlineReasonCell.tsx`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.documents.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `contracts/openapi.yaml`
- `db/sql/0974_file_capture_edit.sql`
Tests:
- `apps/web/src/pages/documentsCapture.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/warehouseInline.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-e5-inline-capture-date.md`
- `docs/changelog-fragments/2026-12-03-e5-inline-warehouse.md`
- `docs/customer/library-and-documents.md`
- `docs/customer/warehouse.md`
