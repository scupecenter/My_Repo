# Restack of #1661: conflict-free (base feat/eng1-expiry-kinds merged in)

Spec note for PR #2465, written in the verification pass from the diff against its base branch (feat/eng1-expiry-kinds). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Restack of #1661: conflict-free (base feat/eng1-expiry-kinds merged in)
- Base branch: `feat/eng1-expiry-kinds`
- Migration: 1610_document_expiry_recipients 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/app.module.ts`
- `apps/api/src/settings/expiry-documents.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/ExpiryDocuments.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
## Tests
- `apps/api/test/doc-expiry.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-01-document-expiry-recipients.md`
