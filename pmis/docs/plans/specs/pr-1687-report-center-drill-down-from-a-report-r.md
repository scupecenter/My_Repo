# Report Center: drill-down from a report row to its record (R5)

Spec note for PR #1687, extracted from the diff against its base branch (`feat/report-center-base`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Report Center: drill-down from a report row to its record (R5)
- Base branch: `feat/report-center-base`
- Size: 14 files changed, 54 insertions(+), 23 deletions(-)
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
- opens the record behind a row (drill-down) from the table (`apps/web/src/pages/ReportCenter.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/api/src/reports/reports.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.reports.ts`
- `apps/web/src/pages/ReportCenter.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/reports.test.ts`
- `apps/web/src/pages/ReportCenter.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-rc-r5-drilldown.md`
- `docs/reference/relations-map.md`
