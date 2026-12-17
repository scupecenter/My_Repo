# feat(nav): Data reset and Recycle bin move to Administration (decision 5)

Spec note for PR #1091, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(nav): Data reset and Recycle bin move to Administration (decision 5)
- Base branch: `main`
- Size: 11 files changed (prepared on main 4d2c38ca8b61 in wave10 prep; insertions/deletions in the prepared diff)
- Class: Behavior-changing: touches apps/api, apps/web, db
- Migration: 0982_nav_reset_recycle_admin.sql
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en changed (group_admin), ar unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (1): group_admin
- ar (0): none

## Tests added
- none

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/0982_nav_reset_recycle_admin/migration.sql`
- `apps/web/src/lib/navItems.ts` (catalogue home on main; components/navItems.ts re-exports it)
- `apps/web/src/pages/DataHub.tsx` (admin widget links removed)
- `apps/web/src/i18n/en.json`
- `db/sql/0982_nav_reset_recycle_admin.sql`
Tests:
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/pages/dataHub.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-nav-admin-reset-recycle.md`
