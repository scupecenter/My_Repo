# feat(web): totals row in the wide table and Documents grid (N-019 part 2, stacked on #811)

Spec note for PR #2474, written in the verification pass from the diff against its base branch (n019b-tracks). It states what the PR contains and adds no scope.

## Covering spec
- `docs/plans/specs/table-kit-shared.md`

## What the PR changes
- Title: feat(web): totals row in the wide table and Documents grid (N-019 part 2, stacked on #811)
- Base branch: `n019b-tracks`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/DocumentsGrid.test.tsx`
- `apps/web/src/components/DocumentsGrid.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/components/WideTable.totals.test.tsx`
- `apps/web/src/components/WideTable.tsx`
- `apps/web/src/lib/columnTotals.ts`
- `apps/web/src/lib/uiExtras.ts`
## Tests
- `apps/web/e2e/column-totals-wide.spec.ts`
- `apps/web/src/components/DocumentsGrid.test.tsx`
- `apps/web/src/components/WideTable.totals.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-n019-totals-row.md`
- `docs/customer/table-kit-grids.md`
