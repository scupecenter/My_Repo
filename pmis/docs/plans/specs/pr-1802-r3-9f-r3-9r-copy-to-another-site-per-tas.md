# R3-9F/R3-9R: copy to another site per task type and instance number (re-land of #1175)

Spec note for PR #1802, extracted from the diff against its base branch (`build/r3-9-copy-deps`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-9F/R3-9R: copy to another site per task type and instance number (re-land of #1175)
- Base branch: `build/r3-9-copy-deps`
- Size: 9 files changed, 66 insertions(+), 9 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, db
- Migration: 1779_repeatable_tasks.sql
- Contract (`contracts/openapi.yaml`): unchanged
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
- en (1): s_missing_instance
- ar (1): s_missing_instance

## Tests added
- works per task type and instance number: instance 2 is matched only with instance 2 of the target site (`apps/web/src/components/TaskCopyToSite.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1779_repeatable_tasks/migration.sql`
- `apps/web/src/components/TaskCopyToSite.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `db/sql/1779_repeatable_tasks.sql`
Tests:
- `apps/web/src/components/TaskCopyToSite.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-04-pr1802-r3-9.md`
