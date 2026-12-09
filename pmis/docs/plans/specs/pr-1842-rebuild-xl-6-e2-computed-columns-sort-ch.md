# Rebuild: XL-6 e2 computed columns sort, checklist, totals

Spec note for PR #1842, extracted from the diff against its base branch (`feat/grid-excel-c3-r`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Rebuild: XL-6 e2 computed columns sort, checklist, totals
- Base branch: `feat/grid-excel-c3-r`
- Size: 13 files changed, 223 insertions(+), 17 deletions(-)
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
- a computed column on the register grid (XL-6 e2) (`apps/api/test/register-computed-grid.test.ts`)
- sorts numerically, blanks last, both directions (0.15.1373) (`apps/api/test/register-computed-grid.test.ts`)
- lists its distinct values with counts in the checklist, narrowed by the active filter (0.15.1374) (`apps/api/test/register-computed-grid.test.ts`)
- counts, sums and averages in the totals row (0.15.1376) (`apps/api/test/register-computed-grid.test.ts`)
- is offered as a number field of the filter catalog and takes the number range (`apps/api/test/register-computed-grid.test.ts`)
- ${c.locale}/${c.theme} (`apps/web/e2e/register-grid-computed.spec.ts`)
- the header menu of a computed column sorts and checklists it like a number (`apps/web/e2e/register-grid-computed.spec.ts`)
- totalColCodes (0.15.1376 + XL-6 e2) (`apps/web/src/lib/registerTotals.test.ts`)
- picks the visible number-typed columns, a computed column included (`apps/web/src/lib/registerTotals.test.ts`)
- an empty table totals nothing (`apps/web/src/lib/registerTotals.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/lib/registerSort.ts`
- `apps/web/src/lib/registerTotals.ts`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/handlers.views.ts`
- `apps/web/src/mocks/registersData.ts`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/api/test/register-computed-grid.test.ts`
- `apps/web/e2e/register-grid-computed.spec.ts`
- `apps/web/src/lib/registerSort.test.ts`
- `apps/web/src/lib/registerTotals.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-calc-columns-grid.md`
