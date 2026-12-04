# feat(web): saved-view tabs as reorderable pills (N-079, 0845, 0.15.845)

Spec note for PR #805, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(web): saved-view tabs as reorderable pills (N-079, 0845, 0.15.845)
- Base branch: `main`
- Migration: 0845_view_pills 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/SavedViews.tsx`
- `apps/web/src/components/viewPills.test.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
## Tests
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/viewPills.test.tsx`
## Docs
