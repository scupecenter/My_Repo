# m076: Report Center sort option and region/company pickers

Spec note for PR #1871, extracted from the diff against its base branch (`feat/report-center-base`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: m076: Report Center sort option and region/company pickers
- Base branch: `feat/report-center-base`
- Size: 17 files changed, 302 insertions(+), 97 deletions(-)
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
- m076: the region and company options narrow the run (`apps/api/test/reports.test.ts`)
- m076: the region and company pickers go to the run, and the sort orders the rows on screen (`apps/web/src/pages/ReportCenter.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/api/src/reports/report-schedules.service.ts`
- `apps/api/src/reports/report-sort.ts`
- `apps/api/src/reports/reports.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/ReportCenter.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/report-schedules.test.ts`
- `apps/api/test/report-sort.test.ts`
- `apps/api/test/reports.test.ts`
- `apps/web/src/pages/ReportCenter.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-report-sort-pickers.md`
- `docs/reference/relations-map.md`
