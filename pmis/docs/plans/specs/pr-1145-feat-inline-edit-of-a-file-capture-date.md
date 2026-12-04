# feat: inline edit of a file capture date in the documents list (E5 par

Spec note for PR #1145, written in the verification pass from the diff against its base branch (feat/e5-inline-edit). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: inline edit of a file capture date in the documents list (E5 par
- Base branch: `feat/e5-inline-edit`
- Migration: 0974_file_capture_edit 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/documents/documents.controller.ts`
- `apps/api/src/documents/documents.service.ts`
Web:
- `apps/web/src/api/documents.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/pages/documentsCapture.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/web/src/pages/documentsCapture.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-e5-inline-capture-date.md`
- `docs/customer/library-and-documents.md`
