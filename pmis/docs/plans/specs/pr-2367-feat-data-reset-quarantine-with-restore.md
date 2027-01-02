# feat(data-reset): quarantine with restore, put the files back from Settings (DAY1-21, mig 2781)

Spec note for PR #2367, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(data-reset): quarantine with restore, put the files back from Settings (DAY1-21, mig 2781)
- Base branch: `main`
- Migration: 202701021320_data_reset_restore_files 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/settings/data-reset-files.ts`
- `apps/api/src/settings/data-reset.controller.ts`
- `apps/api/src/settings/data-reset.service.ts`
Web:
- `apps/web/src/api/dataReset.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/dataReset.test.tsx`
- `apps/web/src/pages/settings/DataReset.tsx`
## Tests
- `apps/api/test/data-reset-files.test.ts`
- `apps/web/src/pages/dataReset.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-data-reset-restore-files.md`
- `docs/ops/data-reset.md`
