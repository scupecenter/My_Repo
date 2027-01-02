# feat(import): correct a refused row in the upload preview (DI-11, 1060)

Spec note for PR #964, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(import): correct a refused row in the upload preview (DI-11, 1060)
- Base branch: `main`
- Migration: 202701021408_fix_batch_row 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/templates/import.service.ts`
- `apps/api/src/templates/templates.controller.ts`
Web:
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/FixRowDialog.tsx`
- `apps/web/src/pages/RegisterBatch.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/registers.test.tsx`
## Tests
- `apps/api/test/templates-import.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/registers.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-di11-fix-row.md`
