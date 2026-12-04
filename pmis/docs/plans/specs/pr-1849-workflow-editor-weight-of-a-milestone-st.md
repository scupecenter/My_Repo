# Workflow editor: weight of a milestone, stored and shown (re-land of #440, migration 1962)

Spec note for PR #1849, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Workflow editor: weight of a milestone, stored and shown (re-land of #440, migration 1962)
- Base branch: `main`
- Size: 22 files changed, 415 insertions(+), 4 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1962_milestone_weight.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT /versions/:version/milestones/:milestone/weight (`apps/api/src/workflow/workflow-editor.controller.ts`)

## Contract paths added
- /workflow/versions/{version}/milestones/{milestone_code}/weight

## Schema models added
- none

## Settings keys referenced
- studio.ms_weight
- studio.ms_weight_hint
- studio.ms_weight_on
- studio.ms_weight_value
- studio.ms_weight_group
- studio.ms_weight_total
- common.save

## Strings added (key names)
- en (6): ms_weight, ms_weight_hint, ms_weight_on, ms_weight_value, ms_weight_group, ms_weight_total
- ar (6): ms_weight, ms_weight_hint, ms_weight_on, ms_weight_value, ms_weight_group, ms_weight_total

## Tests added
- the weight of a milestone (1962: stored and shown only) (`apps/api/test/sla-weight.test.ts`)
- is refused outside a draft, set in a draft with a reason, listed in the version and copied to the next draft (`apps/api/test/sla-weight.test.ts`)
- stores the weight of a milestone in a draft and shows the group total (D53b) (`apps/web/src/pages/studio.test.tsx`)

## Files
Code:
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
Tests:
- `apps/api/test/sla-weight.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/studio.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-milestone-weight.md`
