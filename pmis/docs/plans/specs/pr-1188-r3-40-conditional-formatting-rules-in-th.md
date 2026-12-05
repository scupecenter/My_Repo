# R3-40: conditional formatting rules in the shared small tables

Spec note for PR #1188, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-40: conditional formatting rules in the shared small tables
- Base branch: `main`
- Size: 19 files changed, 275 insertions(+), 37 deletions(-)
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
- conditional formatting in a StandardTable (`apps/web/src/components/standardTableFormat.test.tsx`)
- changes nothing without rules (`apps/web/src/components/standardTableFormat.test.tsx`)
- colours only the cells that meet a cell rule and names the rule in the tooltip (`apps/web/src/components/standardTableFormat.test.tsx`)
- colours the whole row for a row rule, the first matching rule wins, and a rule on an unknown column is ignored (`apps/web/src/components/standardTableFormat.test.tsx`)
- plain-text columns (every table) (`apps/web/src/lib/condFormat.test.ts`)
- reads the kind from the cell texts (`apps/web/src/lib/condFormat.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/LayoutPanel.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/components/logs/LogTable.tsx`
- `apps/web/src/components/useFormatRules.ts`
- `apps/web/src/lib/condFormat.ts`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/logs/AuditLog.tsx`
- `apps/web/src/pages/logs/FieldChanges.tsx`
- `apps/web/src/pages/logs/SystemLog.tsx`
Tests:
- `apps/web/src/components/standardTableFormat.test.tsx`
- `apps/web/src/lib/condFormat.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-cond-format-all-tables.md`
- `docs/ops/cond-format-all-tables.md`
