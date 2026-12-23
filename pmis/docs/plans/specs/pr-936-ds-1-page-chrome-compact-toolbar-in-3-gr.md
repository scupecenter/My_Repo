# DS-1: page chrome compact (toolbar in 3 groups, one button size)

Spec note for PR #936, written in the verification pass from the diff against its base branch (feat/ds4-stage1). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: DS-1: page chrome compact (toolbar in 3 groups, one button size)
- Base branch: `feat/ds4-stage1`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
- `apps/api/src/app.module.ts`
Web:
- `apps/web/src/components/PageHeader.tsx`
- `apps/web/src/components/TableStandard.tsx`
- `apps/web/src/components/ui/Toolbar.tsx`
- `apps/web/src/components/ui/ui.test.tsx`
## Tests
- `apps/web/src/components/ui/ui.test.tsx`
## Docs
