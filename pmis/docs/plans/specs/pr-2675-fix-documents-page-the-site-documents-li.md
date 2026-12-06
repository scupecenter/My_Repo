# fix(documents): page the site Documents list by cursor with a count and Show more

Spec note for PR #2675, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(documents): page the site Documents list by cursor with a count and Show more
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/documents.ts`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/components/siteDocumentsLoadMore.test.tsx`
## Tests
- `apps/web/src/components/siteDocumentsLoadMore.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-documents-load-more.md`
