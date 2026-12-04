# feat(web): multi-level grouping saved with the view (0992)

Spec note for PR #1063, written in the verification pass from the diff against its base branch (feat/table-groupby). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): multi-level grouping saved with the view (0992)
- Base branch: `feat/table-groupby`
- Migration: 0992_view_group_levels 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/views/saved-views.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/lib/tablePrefs.ts`
- `apps/web/src/pages/logs/logs.test.tsx`
- `apps/web/src/pages/tables.test.tsx`
## Tests
- `apps/api/test/view-group-levels.test.ts`
- `apps/web/src/pages/logs/logs.test.tsx`
- `apps/web/src/pages/tables.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-multi-level-groups.md`
