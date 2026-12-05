# feat(web): PageHeader batch 2 (unification decision 4)

Spec note for PR #1088, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): PageHeader batch 2 (unification decision 4)
- Base branch: `main`
- Size: 11 files changed, 79 insertions(+), 20 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- PageHeader batch 2 (`apps/web/src/components/pageHeader.batch2.test.tsx`)
- renders title, subtitle and the help bubble (`apps/web/src/components/pageHeader.batch2.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/Companies.tsx`
- `apps/web/src/pages/CustomRegistersHub.tsx`
- `apps/web/src/pages/Guide.tsx`
- `apps/web/src/pages/ManualItems.tsx`
- `apps/web/src/pages/MyLabels.tsx`
- `apps/web/src/pages/WhatsNew.tsx`
Tests:
- `apps/web/src/components/pageHeader.batch2.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-pageheader-batch-2.md`
