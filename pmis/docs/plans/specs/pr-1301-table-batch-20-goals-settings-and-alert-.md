# Table batch 20: goals settings and alert rules on StandardTable

Spec note for PR #1301, extracted from the diff against its base branch (`feat/table-batch-19`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 20: goals settings and alert rules on StandardTable
- Base branch: `feat/table-batch-19`
- Size: 7 files changed, 95 insertions(+), 89 deletions(-)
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
- common.yes
- common.no
- common.edit
- goals.name_en
- goals.name_ar
- goals.metric
- goals.region
- goals.all_regions
- goals.period
- goals.target
- goals.active
- goals.remove
- goals.none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 20 uses StandardTable (`apps/web/src/pages/tableBatch20.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/GoalsSettings.tsx`
Tests:
- `apps/web/src/pages/tableBatch20.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-20.md`
