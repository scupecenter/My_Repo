# R3-40: conditional formatting rules in the shared small tables

Spec note for PR #1188, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: R3-40: conditional formatting rules in the shared small tables
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/LayoutPanel.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/TaskGrid.tsx`
- `apps/web/src/components/logs/LogTable.tsx`
- `apps/web/src/components/standardTableFormat.test.tsx`
- `apps/web/src/components/useFormatRules.ts`
- `apps/web/src/lib/condFormat.test.ts`
- `apps/web/src/lib/condFormat.ts`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/library/Archive.tsx`
## Tests
- `apps/web/src/components/standardTableFormat.test.tsx`
- `apps/web/src/lib/condFormat.test.ts`
## Docs
- `docs/changelog-fragments/2026-11-30-cond-format-all-tables.md`
- `docs/ops/cond-format-all-tables.md`
