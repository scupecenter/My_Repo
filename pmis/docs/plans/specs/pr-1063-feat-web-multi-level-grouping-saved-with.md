# feat(web): multi-level grouping saved with the view (0992)

Spec note for PR #1063, extracted from the diff against its base branch (`feat/table-groupby`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): multi-level grouping saved with the view (0992)
- Base branch: `feat/table-groupby`
- Size: 19 files changed, 241 insertions(+), 54 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0992_view_group_levels.sql, 992_view_group_levels.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (2): group_then, group_no_more
- ar (2): group_then, group_no_more

## Tests added
- sv_strip and columns.group (`apps/api/test/view-group-levels.test.ts`)
- knows the group key (changed in place) and keeps the levels of visible columns in order (`apps/api/test/view-group-levels.test.ts`)
- groups by a second level inside the first, and removing the first level removes both (`apps/web/src/pages/logs/logs.test.tsx`)
- keeps up to three distinct group levels, and drops the ones that are not columns of the table (`apps/web/src/pages/tables.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/api/prisma/migrations/0992_view_group_levels/migration.sql`
- `apps/api/src/views/saved-views.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/tablePrefs.ts`
- `contracts/openapi.yaml`
- `db/sql/0992_view_group_levels.sql`
- `db/sql/0992_view_group_levels.sql`
Tests:
- `apps/api/test/view-group-levels.test.ts`
- `apps/web/src/pages/logs/logs.test.tsx`
- `apps/web/src/pages/tables.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-multi-level-groups.md`
