# Workflow editor: weight of a milestone, stored and shown (re-land of #440, migration 1962)

Spec note for PR #1849, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Workflow editor: weight of a milestone, stored and shown (re-land of #440, migration 1962)
- Base branch: `main`
- Migration: 1962_milestone_weight

## Files
- `HANDOVER.md`
- `apps/api/prisma/migrations/1962_milestone_weight/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/workflow/workflow-editor.controller.ts`
- `apps/api/src/workflow/workflow-editor.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/workflowEditor.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.workflowEditor.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/studio/StudioForms.tsx`
- `apps/web/src/pages/settings/studio/studioCtx.tsx`
- `apps/web/src/pages/settings/wf/model.ts`
- `contracts/openapi.yaml`
- `db/sql/1962_milestone_weight.sql`
## Tests
- `apps/api/test/sla-weight.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/studio.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-02-milestone-weight.md`
