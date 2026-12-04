# UX-6 step 2: checklist sub-items from record links (1067)

Spec note for PR #1118, written in the verification pass from the diff against its base branch (feat/fr2-record-links). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: UX-6 step 2: checklist sub-items from record links (1067)
- Base branch: `feat/fr2-record-links`
- Migration: 1066_record_checklists 1067_checklist_sub_items 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/app.module.ts`
- `apps/api/src/workflow/record-checklist.controller.ts`
- `apps/api/src/workflow/record-checklist.service.ts`
Web:
- `apps/web/src/api/recordChecklist.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/RecordChecklist.test.tsx`
- `apps/web/src/components/RecordChecklist.tsx`
- `apps/web/src/components/RecordChecklistSub.test.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
## Tests
- `apps/api/test/record-checklist.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/RecordChecklist.test.tsx`
- `apps/web/src/components/RecordChecklistSub.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-29-ux6-record-checklists.md`
- `docs/changelog-fragments/2026-11-29-ux6-sub-items.md`
- `docs/reference/relations-map.md`
