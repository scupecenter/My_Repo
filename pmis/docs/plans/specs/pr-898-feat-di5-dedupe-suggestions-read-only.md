# feat(di5): dedupe suggestions (read only)

Spec note for PR #898, written in the verification pass from the diff against its base branch (di/feat/di4-learned-mappings). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(di5): dedupe suggestions (read only)
- Base branch: `di/feat/di4-learned-mappings`
- Migration: 1641_dedupe_suggestions 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/master-import/mapping.service.ts`
- `apps/api/src/master-import/master-import.controller.ts`
Web:
- `apps/web/src/api/masterImport.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/IntakeReview.test.tsx`
- `apps/web/src/pages/IntakeReview.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/api/test/intake-staging.test.ts`
- `apps/web/src/pages/IntakeReview.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-di5-dedupe-suggestions.md`
