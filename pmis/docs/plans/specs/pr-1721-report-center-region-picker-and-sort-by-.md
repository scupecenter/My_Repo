# Report Center: region picker and sort by a column (m074/m076, contract 0.15.1700, stacked on #1698)

Spec note for PR #1721, extracted from the diff against its base branch (`feat/report-canvas-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Report Center: region picker and sort by a column (m074/m076, contract 0.15.1700, stacked on #1698)
- Base branch: `feat/report-canvas-v2`
- Size: 13 files changed, 170 insertions(+), 28 deletions(-)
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
- en (0): none
- ar (0): none

## Tests added
- report sort (`apps/api/test/report-sort.test.ts`)
- keeps the order when no column is given (`apps/api/test/report-sort.test.ts`)
- sorts text with the numeric collation, ascending by default and descending on request (`apps/api/test/report-sort.test.ts`)
- sorts numbers as numbers, empty values last in both directions, ties keep their order (`apps/api/test/report-sort.test.ts`)
- answers null for a column the report does not have, and does not change the input (`apps/api/test/report-sort.test.ts`)
- picks a region and a sort column, runs with them, and the rows come back in that order (`apps/web/src/pages/ReportCenter.test.tsx`)

## Files
Code:
- `apps/api/src/app.module.ts`
- `apps/api/src/reports/report-layout.ts`
- `apps/api/src/reports/reports.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.reports.ts`
- `apps/web/src/pages/ReportCenter.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/report-sort.test.ts`
- `apps/web/src/pages/ReportCenter.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-report-sort-region.md`
