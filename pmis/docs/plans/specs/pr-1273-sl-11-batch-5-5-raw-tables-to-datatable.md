# SL-11 batch 5: 5 raw tables to DataTable (metric 128 to 123)

Spec note for PR #1273, written in the verification pass from the diff against its base branch (feat/sl11-tables-4). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: SL-11 batch 5: 5 raw tables to DataTable (metric 128 to 123)
- Base branch: `feat/sl11-tables-4`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/DataTable.tsx`
- `apps/web/src/lib/tableMetric.test.ts`
- `apps/web/src/pages/Assignments.tsx`
- `apps/web/src/pages/CompanyScoreRanking.tsx`
- `apps/web/src/pages/Delegation.tsx`
- `apps/web/src/pages/Roles.tsx`
- `apps/web/src/pages/SecurityLog.tsx`
## Tests
- `apps/web/src/lib/tableMetric.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-03-sl11-b5.md`
