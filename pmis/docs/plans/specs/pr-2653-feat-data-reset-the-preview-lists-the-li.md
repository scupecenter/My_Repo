# feat(data-reset): the preview lists the links that would dangle (L6, 0641, 0.15.641) (BRN-03)

Spec note for PR #2653, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(data-reset): the preview lists the links that would dangle (L6, 0641, 0.15.641) (BRN-03)
- Base branch: `main`
- Migration: 0641_data_reset_dangling_links 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/dataReset.test.tsx`
- `apps/web/src/pages/settings/DataReset.tsx`
## Tests
- `apps/api/test/settings-data-reset.test.ts`
- `apps/web/src/pages/dataReset.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-data-reset-dangling-links.md`
- `docs/ops/data-reset.md`
