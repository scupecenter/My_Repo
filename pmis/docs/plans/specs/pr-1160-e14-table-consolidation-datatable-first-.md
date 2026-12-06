# E14 table consolidation: DataTable, first batch, tracked metric

Spec note for PR #1160, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: E14 table consolidation: DataTable, first batch, tracked metric
- Base branch: `main`
- Size: 7 files changed, 147 insertions(+), 21 deletions(-)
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
- DataTable (E14) (`apps/web/src/components/dataTable.test.tsx`)
- renders the header, one row per item, and the classes and attributes it is given (`apps/web/src/components/dataTable.test.tsx`)
- E14: raw tables in screens (the number only goes down) (`apps/web/src/lib/tableMetric.test.ts`)
- has no more hand-written <table> than the baseline, and the table components are the allowed place (`apps/web/src/lib/tableMetric.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/DataTable.tsx`
- `apps/web/src/pages/logs/JobRuns.tsx`
Tests:
- `apps/web/src/components/dataTable.test.tsx`
- `apps/web/src/lib/tableMetric.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-e14-datatable-b1.md`
