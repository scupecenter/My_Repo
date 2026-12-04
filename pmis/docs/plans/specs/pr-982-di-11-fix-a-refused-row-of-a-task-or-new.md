# DI-11: fix a refused row of a task or new-sites upload in the preview (1061)

Spec note for PR #982, written in the verification pass from the diff against its base branch (di/feat/di11-fix-row). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: DI-11: fix a refused row of a task or new-sites upload in the preview (1061)
- Base branch: `di/feat/di11-fix-row`
- Migration: 1061_fix_batch_row_raw 
- Contract (`contracts/openapi.yaml`): changed
- Strings: no change

## Files
API:
- `apps/api/src/templates/import.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/RegisterBatch.tsx`
## Tests
- `apps/api/test/templates-streams.test.ts`
## Docs
- `docs/changelog-fragments/2026-11-29-di11-fix-row-tasks-sites.md`
