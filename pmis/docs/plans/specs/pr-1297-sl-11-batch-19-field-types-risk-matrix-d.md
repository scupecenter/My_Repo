# SL-11 batch 19: field types, risk matrix, documents grid, pivot to Dat

Spec note for PR #1297, written in the verification pass from the diff against its base branch (feat/sl11-tables-18). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: SL-11 batch 19: field types, risk matrix, documents grid, pivot to Dat
- Base branch: `feat/sl11-tables-18`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/DataTable.tsx`
- `apps/web/src/components/DocumentsGrid.tsx`
- `apps/web/src/components/RegisterFieldTypes.tsx`
- `apps/web/src/components/RegisterRiskMatrix.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/lib/tableMetric.test.ts`
## Tests
- `apps/web/src/lib/tableMetric.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-03-sl11-b19.md`
