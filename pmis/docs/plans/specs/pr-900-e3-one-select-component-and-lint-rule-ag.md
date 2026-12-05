# E3: one Select component and lint rule against raw select

Spec note for PR #900, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: E3: one Select component and lint rule against raw select
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/AccessGuide.tsx`
- `apps/web/src/components/AccessRequestsPanel.tsx`
- `apps/web/src/components/AdminTaskOverride.tsx`
- `apps/web/src/components/AssignDialog.tsx`
- `apps/web/src/components/AssignmentPanels.tsx`
- `apps/web/src/components/BatchReview.tsx`
- `apps/web/src/components/BulkSetFieldDialog.tsx`
- `apps/web/src/components/ColumnDialog.tsx`
- `apps/web/src/components/Comments.tsx`
- `apps/web/src/components/CompanyContactsDocuments.tsx`
- `apps/web/src/components/CompanyOnboarding.tsx`
- `apps/web/src/components/CustomFactorsSettings.tsx`
## Tests
- `apps/web/src/components/Select.test.tsx`
## Docs
