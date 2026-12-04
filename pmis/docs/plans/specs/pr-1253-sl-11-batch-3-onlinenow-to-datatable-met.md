# SL-11 batch 3: OnlineNow to DataTable (metric 129 to 128)

Spec note for PR #1253, written in the verification pass from the diff against its base branch (feat/sl11-tables-2). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: SL-11 batch 3: OnlineNow to DataTable (metric 129 to 128)
- Base branch: `feat/sl11-tables-2`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/DataTable.tsx`
- `apps/web/src/lib/tableMetric.test.ts`
- `apps/web/src/pages/OnlineNow.tsx`
## Tests
- `apps/web/src/lib/tableMetric.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-03-sl11-b3.md`
