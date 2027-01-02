# Parent progress roll-up, off by default (ENG-13)

Spec note for PR #1549, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Parent progress roll-up, off by default (ENG-13)
- Base branch: `main`
- Size: 30 files changed, 1406 insertions(+), 18 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 202701021557_parent_progress_setting.sql, 625_sub_tasks.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /sub-tasks/:kind/:parentId (`apps/api/src/workflow/tasks.controller.ts`)
- POST /sub-tasks/:kind/:parentId (`apps/api/src/workflow/tasks.controller.ts`)
- PATCH /sub-tasks/:kind/:parentId/:id (`apps/api/src/workflow/tasks.controller.ts`)

## Contract paths added
- /sub-tasks/{kind}/{parent_id}
- /sub-tasks/{kind}/{parent_id}/{sub_task_id}

## Schema models added
- none

## Settings keys referenced
- app.region_ids

## Strings added (key names)
- en (9): title, label, hint, done, empty, error, enabled, tasks, records
- ar (9): title, label, hint, done, empty, error, enabled, tasks, records

## Tests added
- sub-tasks (`apps/api/test/sub-tasks.test.ts`)
- task: add, roll up, owner moves own line, the reader cannot write, a stranger sees nothing, remove hides (`apps/api/test/sub-tasks.test.ts`)
- record: sub-tasks hang on the logical record and follow its register module (`apps/api/test/sub-tasks.test.ts`)
- ParentProgress (`apps/web/src/components/ParentProgress.test.tsx`)
- shows nothing while the setting is off (the default) (`apps/web/src/components/ParentProgress.test.tsx`)
- shows the derived percentage and counts when on (`apps/web/src/components/ParentProgress.test.tsx`)
- stays hidden for records when only tasks are switched on (`apps/web/src/components/ParentProgress.test.tsx`)
- SubTasks (0.15.626) (`apps/web/src/components/SubTasks.test.tsx`)
- shows the roll-up and lets the entry level change, add and remove (`apps/web/src/components/SubTasks.test.tsx`)
- lets a view-only owner move only the status and progress of their own line (`apps/web/src/components/SubTasks.test.tsx`)
- explains that a global record takes none (`apps/web/src/components/SubTasks.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/202701021556_sub_tasks/migration.sql`
- `apps/api/prisma/migrations/202701021557_parent_progress_setting/migration.sql`
- `apps/api/src/workflow/tasks.controller.ts`
- `apps/api/src/workflow/workflow.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/api/x.ts`
- `apps/web/src/components/ParentProgress.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/SubTasks.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.x.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/202701021557_parent_progress_setting.sql`
- `db/sql/202701021556_sub_tasks.sql`
Tests:
- `apps/api/test/sub-tasks.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/ParentProgress.test.tsx`
- `apps/web/src/components/SubTasks.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-eng13-parent-progress.md`
- `docs/customer/README.md`
- `docs/customer/sub-tasks.md`
- `docs/specs/eng-13-parent-progress.md`
