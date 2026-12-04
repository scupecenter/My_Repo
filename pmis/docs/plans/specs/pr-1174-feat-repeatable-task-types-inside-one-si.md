# feat: repeatable task types inside one site (E9, migration 1148)

Spec note for PR #1174, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: repeatable task types inside one site (E9, migration 1148)
- Base branch: `main`
- Migration: 1148_repeatable_tasks 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/documents/grid.service.ts`
- `apps/api/src/insights/insights.service.ts`
- `apps/api/src/sites/sites.service.ts`
- `apps/api/src/workflow/task-detail.service.ts`
- `apps/api/src/workflow/task-view.service.ts`
- `apps/api/src/workflow/workflow-editor.controller.ts`
- `apps/api/src/workflow/workflow-editor.service.ts`
Web:
- `apps/web/src/api/adminEdit.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/workflowEditor.ts`
- `apps/web/src/components/AddTaskInstance.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/studio/StudioClosing.tsx`
- `apps/web/src/pages/settings/studio/StudioForms.tsx`
- `apps/web/src/pages/settings/studio/StudioPending.tsx`
- `apps/web/src/pages/settings/studio/studioCtx.tsx`
- `apps/web/src/pages/settings/studio/studioModel.ts`
- `apps/web/src/pages/settings/wf/Forms.tsx`
## Tests
- `apps/api/test/repeatable-tasks.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/studioUndo.test.ts`
## Docs
- `docs/changelog-fragments/2026-11-30-repeatable-tasks.md`
- `docs/ops/repeatable-tasks.md`
