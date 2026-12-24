# E14 table consolidation: JobRuns and Deployments on the one TableEngine, tracked metric

Spec note for PR #1160, rebuilt in carrier #4384 over `main` 50d1afd7f9a6. It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: E14 table consolidation: JobRuns and Deployments on TableEngine, first batch, tracked metric
- Base branch: `main`
- The one table engine is TableEngine (TanStack, merged in #4285) behind StandardTable. This carrier adds no second table component: the plain DataTable an earlier rebuild carried is deleted, unused.
- JobRuns and Deployments already drew their lists through StandardTable; the last hand-written table on the screen, the scheduler registry panel inside JobRuns, now draws through StandardTable too, with its switches, reason and save unchanged. Both screens gain per-column filters; numeric columns (duration, rows, migration count) carry raw values, so sorting is numeric and the totals row sums the loaded, filtered rows.
- Raw-table metric measured 2026-12-23 over every `.tsx` under `apps/web/src` on main: 160 hand-written tables; this carrier removes 1, so the baseline in `tableMetric.test.ts` is 159. `rawTablesBaseline.json` is corrected to the measured counts (Dashboard 6 -> 3, JobRuns removed at 0; 122 files, 154 tables).
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged (existing keys reused for the registry columns)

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
- E14: raw tables in screens (the number only goes down) (`apps/web/src/lib/tableMetric.test.ts`)
- draws the job registry through the table engine: search narrows it, the switches stay (`apps/web/src/pages/logs/logs.test.tsx`)
- filters job runs per column and totals the numeric columns over the loaded rows (`apps/web/src/pages/logs/logs.test.tsx`)
- filters, sorts and totals deployments through the engine (`apps/web/src/pages/logs/logs.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/logs/JobRuns.tsx`
- `apps/web/src/components/rawTablesBaseline.json`
Tests:
- `apps/web/src/lib/tableMetric.test.ts`
- `apps/web/src/pages/logs/logs.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-e14-datatable-b1.md`
- `docs/plans/2026-12-04-pr-1160-e14-table-consolidation-datatable-first-.md`
- `docs/plans/specs/pr-1160-e14-table-consolidation-datatable-first-.md`
- `tools/quality/structurizr/inventory.json` (counts: main + 4 files, 3 of them docs)
