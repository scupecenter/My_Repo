# SL-11 batch 8: DashboardShare, InsightPanels and WorkflowLocks to Data

Spec note for PR #1278, written in the verification pass from the diff against its base branch (feat/sl11-tables-7). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: SL-11 batch 8: DashboardShare, InsightPanels and WorkflowLocks to Data
- Base branch: `feat/sl11-tables-7`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/DashboardShare.tsx`
- `apps/web/src/components/InsightPanels.tsx`
- `apps/web/src/components/WorkflowLocks.tsx`
- `apps/web/src/lib/tableMetric.test.ts`
## Tests
- `apps/web/src/lib/tableMetric.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-03-sl11-b8.md`
