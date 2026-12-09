# s13k: Earned Value completed on the budget report (PV, SPI, contractor lines, regions, trend)

Spec note for PR #1817, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: s13k: Earned Value completed on the budget report (PV, SPI, contractor lines, regions, trend)
- Base branch: `main`
- Size: 14 files changed, 465 insertions(+), 183 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (11): ev_pv, pv_hint, ev_spi, spi_hint, ev_regions, ev_region, ev_region_gap_n, ev_region_gap, ev_trend, ev_month, ev_ac
- ar (11): ev_pv, pv_hint, ev_spi, spi_hint, ev_regions, ev_region, ev_region_gap_n, ev_region_gap, ev_trend, ev_month, ev_ac

## Tests added
- earned value arithmetic (s13k) (`apps/api/test/earned-value.test.ts`)
- the window runs from the earliest start to the latest finish; none without both, or when the finish is not after the start (`apps/api/test/earned-value.test.ts`)
- planned value is a straight line: 0 before the start, 1 after the finish, proportional between (`apps/api/test/earned-value.test.ts`)
- progress counts approved tasks by approval date; an approved task without a date counts from today only (`apps/api/test/earned-value.test.ts`)
- CPI, SPI, EAC and VAC for a line (`apps/api/test/earned-value.test.ts`)
- no cost yet gives no CPI; no dates gives no PV or SPI; no tasks gives nothing (`apps/api/test/earned-value.test.ts`)
- twelve month points end on today (`apps/api/test/earned-value.test.ts`)
- GET /finance-hub/budget: earned value per site line (`apps/api/test/finance-earned-value.test.ts`)
- computes progress_pct, ev, cpi, eac and vac from the milestone tasks, nulls without tasks and on party lines (`apps/api/test/finance-earned-value.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/finance-hub/earned-value.ts`
- `apps/api/src/finance-hub/finance-budget.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/pages/FinanceHub.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/earned-value.test.ts`
- `apps/api/test/finance-earned-value.test.ts`
- `apps/web/src/pages/financeHub.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-s13k-earned-value-pv-spi.md`
