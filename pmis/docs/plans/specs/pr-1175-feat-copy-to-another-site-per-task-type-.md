# feat: copy to another site per task type and instance number (on #1174)

Spec note for PR #1175, extracted from the diff against its base branch (`feat/e9-repeatable-tasks`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat: copy to another site per task type and instance number (on #1174)
- Base branch: `feat/e9-repeatable-tasks`
- Size: 40 files changed, 1349 insertions(+), 21 deletions(-)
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
- en (39): action, title, hint, fields, f_values, n_values_one, n_values_other, nothing, sites, search, pick, no_sites, dry_run, line_writes, line_overwrites, s_loading, s_missing, s_missing_instance, s_locked, s_same, s_needs_overwrite, overwrite, go, done, remove
- ar (43): action, title, hint, fields, f_values, n_values_zero, n_values_one, n_values_two, n_values_few, n_values_many, n_values_other, nothing, sites, search, pick, no_sites, dry_run, line_writes, line_overwrites, s_loading, s_missing, s_missing_instance, s_locked, s_same, s_needs_overwrite

## Tests added
- repeatable tasks (`apps/api/test/repeatable-tasks.test.ts`)
- existing rows are instance 1, the flag is OFF and a second task of an ordinary type is refused (`apps/api/test/repeatable-tasks.test.ts`)
- adds instance 2 and 3 of a repeatable type; lookups still read instance 1 (`apps/api/test/repeatable-tasks.test.ts`)
- the merge clash rule pairs tasks by (type, instance) (`apps/api/test/repeatable-tasks.test.ts`)
- the app role may run the add function (the admin check inside it decides who may) (`apps/api/test/repeatable-tasks.test.ts`)
- Copy to another site (`apps/web/src/components/TaskCopyToSite.test.tsx`)
- shows the dry run for a chosen site, writes the dates with the normal task save and lists the result (`apps/web/src/components/TaskCopyToSite.test.tsx`)
- works per task type and instance number: instance 2 is matched only with instance 2 of the target site (`apps/web/src/components/TaskCopyToSite.test.tsx`)
- copy task entries to another site: the dry run (`apps/web/src/lib/taskCopy.test.ts`)
- writes the dates and the filled values, never an empty one (`apps/web/src/lib/taskCopy.test.ts`)
- a field the source leaves empty is not copied (it cannot blank the target) (`apps/web/src/lib/taskCopy.test.ts`)
- asks before replacing: a target that holds a different value is not written unless replacing is allowed (`apps/web/src/lib/taskCopy.test.ts`)
- only the chosen fields are written, and what is already equal is left alone (`apps/web/src/lib/taskCopy.test.ts`)
- is refused for a missing task and a task the person cannot edit; a milestone actual date is automatic (`apps/web/src/lib/taskCopy.test.ts`)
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
- `apps/web/src/components/TaskCopyToSite.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/taskCopy.ts`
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
- `apps/web/src/components/TaskCopyToSite.test.tsx`
- `apps/web/src/lib/taskCopy.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/studioUndo.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-repeatable-tasks.md`
- `docs/changelog-fragments/2026-12-03-r39-task-copy-type.md`
- `docs/ops/repeatable-tasks.md`
- `docs/specs/r3-9f-task-copy-instances.md`
