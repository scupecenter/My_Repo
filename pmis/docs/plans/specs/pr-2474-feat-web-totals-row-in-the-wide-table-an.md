# feat(web): totals row in the wide table and Documents grid (N-019 part 2, stacked on #811)

Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.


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


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Totals row in WideTable (numeric columns, totals function per column) | components/WideTable.tsx imports lib/columnTotals.ts; WideTable.totals.test.tsx |
| 2 | Totals row in the Documents grid | components/DocumentsGrid.tsx and DocumentsGrid.test.tsx |
| 3 | RegisterViews and uiExtras wiring (display extra totals_row) | components/RegisterViews.tsx; lib/uiExtras.ts |
| 4 | browser test test column-totals-wide.spec.ts | apps/web/e2e/column-totals-wide.spec.ts |
| 5 | Strings EN and AR; changelog fragment; customer doc table-kit-grids.md | docs/changelog-fragments/2026-12-04-n019-totals-row.md; docs/customer/table-kit-grids.md |
| 6 | Covering spec table-kit-shared.md | docs/plans/specs/table-kit-shared.md |
