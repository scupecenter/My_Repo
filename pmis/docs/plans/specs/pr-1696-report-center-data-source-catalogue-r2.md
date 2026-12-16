# Report Center: data source catalogue (R2)

Spec note for PR #1696, extracted from the diff against its base branch (`feat/report-designs-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Report Center: data source catalogue (R2)
- Base branch: `feat/report-designs-v2`
- Size: 13 files changed, 107 insertions(+), 23 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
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
- report data sources (`apps/api/test/reports.test.ts`)
- lists a source group, runs a source under the register grants, and refuses an unknown or unreadable source (`apps/api/test/reports.test.ts`)
- lists the data sources as a group of the library and runs one (`apps/web/src/pages/ReportCenter.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/api/src/reports/report-catalogue.ts`
- `apps/api/src/reports/report-designs.service.ts`
- `apps/api/src/reports/report-schedules.service.ts`
- `apps/api/src/reports/reports.service.ts`
- `apps/web/src/mocks/handlers.reports.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/reports.test.ts`
- `apps/web/src/pages/ReportCenter.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-rc-r2-sources.md`
- `docs/reference/relations-map.md`
