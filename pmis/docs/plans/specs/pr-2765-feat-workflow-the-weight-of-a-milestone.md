# feat(workflow): the weight of a milestone, stored and shown (restore #440)

Spec note for PR #2765, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(workflow): the weight of a milestone, stored and shown (restore #440)
- Base branch: `main`
- Migration: 4156_milestone_weight 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/workflow/workflow-editor.controller.ts`
- `apps/api/src/workflow/workflow-editor.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/workflowEditor.ts`
- `apps/web/src/pages/settings/studio/StudioForms.tsx`
- `apps/web/src/pages/settings/studio/studioCtx.tsx`
- `apps/web/src/pages/settings/wf/model.ts`
- `apps/web/src/pages/studio.test.tsx`
## Tests
- `apps/api/test/sla-weight.test.ts`
- `apps/web/src/pages/studio.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-milestone-weight.md`
