# fix(web): read states for photos, report builder, matrix simulator, task register fields, pickers

Spec note for PR #2716, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): read states for photos, report builder, matrix simulator, task register fields, pickers
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/PhotoField.tsx`
- `apps/web/src/components/RegisterFieldTypes.tsx`
- `apps/web/src/components/RegisterFields.tsx`
- `apps/web/src/components/TaskRegisterFields.tsx`
- `apps/web/src/pages/ReportBuilder.tsx`
- `apps/web/src/pages/readStatesPages6.test.tsx`
- `apps/web/src/pages/settings/MatrixSimulate.tsx`
## Tests
- `apps/web/src/pages/readStatesPages6.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-pages-states-6.md`
