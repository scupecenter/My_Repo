# feat: repeatable task types inside one site (E9, migration 1148)

Spec note for PR #1174, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: repeatable task types inside one site (E9, migration 1148)
- Base branch: `main`
- Size: 34 files changed, 956 insertions(+), 20 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1148_repeatable_tasks.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT /versions/:version/tasks/:task/repeatable (`apps/api/src/workflow/workflow-editor.controller.ts`)
- POST /task-instances (`apps/api/src/workflow/workflow-editor.controller.ts`)

## Contract paths added
- /workflow/versions/{version}/tasks/{task_code}/repeatable
- /workflow/task-instances

## Schema models added
- none

## Settings keys referenced
- wfe.repeatable_on
- wfe.repeatable_off
- wfe.repeatable_hint

## Strings added (key names)
- en (15): repeatable_hint, repeatable_on, repeatable_off, t_closing, t_repeatable, title, add, hint, reason, cancel, added, closing_chip, repeatable, repeatable_chip, change_t_repeatable
- ar (15): repeatable_hint, repeatable_on, repeatable_off, t_closing, t_repeatable, title, add, hint, reason, cancel, added, closing_chip, repeatable, repeatable_chip, change_t_repeatable

## Tests added
- repeatable tasks (`apps/api/test/repeatable-tasks.test.ts`)
- existing rows are instance 1, the flag is OFF and a second task of an ordinary type is refused (`apps/api/test/repeatable-tasks.test.ts`)
- adds instance 2 and 3 of a repeatable type; lookups still read instance 1 (`apps/api/test/repeatable-tasks.test.ts`)
- the merge clash rule pairs tasks by (type, instance) (`apps/api/test/repeatable-tasks.test.ts`)
- the app role may run the add function (the admin check inside it decides who may) (`apps/api/test/repeatable-tasks.test.ts`)
- puts the repeatable flag of the parent back (a light edit) (`apps/web/src/pages/studioUndo.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1148_repeatable_tasks/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/documents/grid.service.ts`
- `apps/api/src/insights/insights.service.ts`
- `apps/api/src/sites/sites.service.ts`
- `apps/api/src/workflow/task-detail.service.ts`
- `apps/api/src/workflow/task-view.service.ts`
- `apps/api/src/workflow/workflow-editor.controller.ts`
- `apps/api/src/workflow/workflow-editor.service.ts`
- `apps/web/src/api/adminEdit.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/workflowEditor.ts`
- `apps/web/src/components/AddTaskInstance.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.workflowEditor.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/studio/StudioClosing.tsx`
- `apps/web/src/pages/settings/studio/StudioForms.tsx`
- `apps/web/src/pages/settings/studio/StudioPending.tsx`
- `apps/web/src/pages/settings/studio/studioCtx.tsx`
- `apps/web/src/pages/settings/studio/studioModel.ts`
- `apps/web/src/pages/settings/wf/Forms.tsx`
- `apps/web/src/pages/settings/wf/model.ts`
- `contracts/openapi.yaml`
- `db/sql/1148_repeatable_tasks.sql`
Tests:
- `apps/api/test/repeatable-tasks.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/studioUndo.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-repeatable-tasks.md`
- `docs/ops/repeatable-tasks.md`
