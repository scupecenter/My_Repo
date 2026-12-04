# feat: weight of a milestone, stored and shown (carry of #440, D53b, migration 4383)

Spec note for PR #2100, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: weight of a milestone, stored and shown (carry of #440, D53b, migration 4383)
- Base branch: `main`
- Migration: 4383_milestone_weight
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/prisma/schema.prisma`
- `apps/api/src/workflow/workflow-editor.controller.ts`
- `apps/api/src/workflow/workflow-editor.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/workflowEditor.ts`
- `apps/web/src/mocks/handlers.workflowEditor.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/studio/StudioForms.tsx`
- `apps/web/src/pages/settings/studio/studioCtx.tsx`
- `apps/web/src/pages/settings/wf/model.ts`
Database:
- `apps/api/prisma/migrations/4383_milestone_weight/migration.sql`
- `db/sql/4383_milestone_weight.sql`

## Tests
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/sla-weight.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/studio.test.tsx`

## Docs
- `HANDOVER.md`
- `docs/changelog-fragments/2026-12-03-milestone-weight.md`

## Commits (without merges)
- docs: HANDOVER row (PR #2100)
- feat: weight of a milestone, stored and shown (carry of closed #440, D53b, migration 4383)
