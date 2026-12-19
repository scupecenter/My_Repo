# Table batch 21: company onboarding items on StandardTable

Spec note for PR #1302, extracted from the diff against its base branch (`feat/table-batch-20`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 21: company onboarding items on StandardTable
- Base branch: `feat/table-batch-20`
- Size: 7 files changed, 45 insertions(+), 50 deletions(-)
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
- wh.yes
- wh.no

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 21 uses StandardTable (`apps/web/src/pages/tableBatch21.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/pages/ContractorPerformance.tsx`
- `apps/web/src/pages/settings/CompanyOnboardingItems.tsx`
Tests:
- `apps/web/src/pages/tableBatch21.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-21.md`
