# Select-to-Chooser rollout part 1: ChooserSelect + first settings screens

Spec note for PR #955, written in the verification pass from the diff against its base branch (feat/e3-chooser-base). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Select-to-Chooser rollout part 1: ChooserSelect + first settings screens
- Base branch: `feat/e3-chooser-base`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
- `apps/api/src/app.module.ts`
Web:
- `apps/web/src/components/ui/ChooserSelect.tsx`
- `apps/web/src/components/ui/chooserSelect.test.tsx`
- `apps/web/src/components/ui/index.ts`
- `apps/web/src/pages/matrixCoverage.test.tsx`
- `apps/web/src/pages/recycleBin.test.tsx`
- `apps/web/src/pages/settings/DataQuality.tsx`
- `apps/web/src/pages/settings/MatrixCoverage.tsx`
- `apps/web/src/pages/settings/RecycleBin.tsx`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `apps/web/src/pages/settings/StaffVisibility.tsx`
## Tests
- `apps/web/src/components/ui/chooserSelect.test.tsx`
- `apps/web/src/pages/matrixCoverage.test.tsx`
- `apps/web/src/pages/recycleBin.test.tsx`
## Docs
