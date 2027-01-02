# DS-4 stage 2a: Switch, Input, Badge

Spec note for PR #913, written in the verification pass from the diff against its base branch (feat/ds4-stage1). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: DS-4 stage 2a: Switch, Input, Badge
- Base branch: `feat/ds4-stage1`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/AssignmentPanels.tsx`
- `apps/web/src/components/ChangePreview.tsx`
- `apps/web/src/components/ColumnDialog.tsx`
- `apps/web/src/components/CompanyContactsDocuments.tsx`
- `apps/web/src/components/DisplayExtrasCard.tsx`
- `apps/web/src/components/DocSlots.tsx`
- `apps/web/src/components/FieldTripSection.tsx`
- `apps/web/src/components/FindReplaceDialog.tsx`
- `apps/web/src/components/HistoricalLoadOption.tsx`
- `apps/web/src/components/InviteDialog.tsx`
- `apps/web/src/components/LayoutPanel.tsx`
- `apps/web/src/components/NotificationPersonalCard.tsx`
## Tests
- `apps/web/src/components/ui/stage2.test.tsx`
- `apps/web/src/pages/exportSchedules.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-ds4-switch-rollout.md`
- `docs/reference/ds4-switch-rollout.md`
