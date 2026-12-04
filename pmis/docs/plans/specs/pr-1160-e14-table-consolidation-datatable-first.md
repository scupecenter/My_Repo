# E14 table consolidation: DataTable, first batch, tracked metric

Spec note for PR #1160, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: E14 table consolidation: DataTable, first batch, tracked metric
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/DataTable.tsx`
- `apps/web/src/components/dataTable.test.tsx`
- `apps/web/src/lib/tableMetric.test.ts`
- `apps/web/src/pages/logs/JobRuns.tsx`
## Tests
- `apps/web/src/components/dataTable.test.tsx`
- `apps/web/src/lib/tableMetric.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-03-e14-datatable-b1.md`
